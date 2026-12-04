import type {
  ArtifactDto,
  ArtifactKind,
  DeploymentDto,
  FactoryEvent,
  Gate,
  GateDto,
  InlineComment,
  NotificationDto,
  NotificationKind,
  ProjectDto,
  RunDto,
  RunKind,
  Stage,
} from '@pixel-atelier/events';
import { and, asc, desc, eq, gt, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { ulid } from 'ulid';

import type { Db } from './client.js';
import {
  artifacts,
  deployments,
  events,
  gates,
  kv,
  notifications,
  ports,
  projects,
  runs,
  secrets,
} from './schema.js';

export type RunRow = typeof runs.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type GateRow = typeof gates.$inferSelect;
export type ArtifactRow = typeof artifacts.$inferSelect;
export type DeploymentRow = typeof deployments.$inferSelect;

const FINAL_STAGES: Stage[] = ['done', 'failed'];

/** Distinct, readable folder colours for projects in the office. */
const PROJECT_COLORS = [
  '#e4572e',
  '#29335c',
  '#f3a712',
  '#669bbc',
  '#8cb369',
  '#a8577e',
  '#3c896d',
  '#f4845f',
];

export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return s || 'app';
}

/** Typed data access for the orchestrator. All writes go through here. */
export class Store {
  constructor(readonly db: Db) {}

  // ---------- projects ----------

  async createProject(input: {
    name: string;
    repoUrl?: string | null;
    gitProvider?: string;
  }): Promise<ProjectRow> {
    const base = slugify(input.name);
    const taken = new Set(
      (
        await this.db
          .select({ slug: projects.slug })
          .from(projects)
          .where(sql`${projects.slug} = ${base} or ${projects.slug} like ${`${base}-%`}`)
      ).map((r) => r.slug),
    );
    let slug = base;
    for (let i = 2; taken.has(slug); i++) slug = `${base}-${String(i)}`;
    const count =
      (await this.db.select({ n: sql<number>`count(*)::int` }).from(projects))[0]?.n ?? 0;
    const [row] = await this.db
      .insert(projects)
      .values({
        id: ulid(),
        name: input.name,
        slug,
        color: PROJECT_COLORS[count % PROJECT_COLORS.length] ?? '#888888',
        repoUrl: input.repoUrl ?? null,
        gitProvider: input.gitProvider ?? 'github',
      })
      .returning();
    return must(row);
  }

  async getProject(id: string): Promise<ProjectRow | undefined> {
    return (await this.db.select().from(projects).where(eq(projects.id, id)))[0];
  }

  async findProjectByRepo(repoUrl: string): Promise<ProjectRow | undefined> {
    return (await this.db.select().from(projects).where(eq(projects.repoUrl, repoUrl)))[0];
  }

  async listProjects(): Promise<ProjectRow[]> {
    return this.db.select().from(projects).orderBy(asc(projects.createdAt));
  }

  async updateProject(id: string, patch: Partial<Pick<ProjectRow, 'repoUrl' | 'defaultBranch'>>) {
    await this.db.update(projects).set(patch).where(eq(projects.id, id));
  }

  /** Remove a project and everything the factory recorded about it. Returns its run ids. */
  async deleteProject(id: string): Promise<string[]> {
    return this.db.transaction(async (tx) => {
      const runIds = (
        await tx.select({ id: runs.id }).from(runs).where(eq(runs.projectId, id))
      ).map((r) => r.id);
      if (runIds.length > 0) {
        await tx.delete(events).where(inArray(events.runId, runIds));
        await tx.delete(notifications).where(inArray(notifications.runId, runIds));
        await tx.delete(artifacts).where(inArray(artifacts.runId, runIds));
        await tx.delete(gates).where(inArray(gates.runId, runIds));
        await tx.delete(deployments).where(eq(deployments.projectId, id));
        await tx.delete(ports).where(
          inArray(
            ports.owner,
            runIds.map((r) => `preview:${r}`),
          ),
        );
        for (const r of runIds) await tx.delete(kv).where(sql`${kv.key} like ${`%${r}%`}`);
        await tx.delete(runs).where(eq(runs.projectId, id));
      }
      await tx.delete(deployments).where(eq(deployments.projectId, id));
      await tx.delete(ports).where(eq(ports.owner, `app:${id}`));
      await tx.delete(secrets).where(eq(secrets.projectId, id));
      await tx.delete(events).where(eq(events.projectId, id));
      await tx.delete(projects).where(eq(projects.id, id));
      return runIds;
    });
  }

  // ---------- runs ----------

  async createRun(input: {
    projectId: string;
    title: string;
    kind: RunKind;
    input: string;
  }): Promise<RunRow> {
    const [row] = await this.db
      .insert(runs)
      .values({ id: ulid(), ...input, stage: 'queued' })
      .returning();
    return must(row);
  }

  async getRun(id: string): Promise<RunRow | undefined> {
    return (await this.db.select().from(runs).where(eq(runs.id, id)))[0];
  }

  async listRuns(opts: { activeOnly?: boolean; limit?: number } = {}): Promise<RunRow[]> {
    const q = this.db.select().from(runs);
    const filtered = opts.activeOnly ? q.where(notInArray(runs.stage, FINAL_STAGES)) : q;
    return filtered.orderBy(desc(runs.createdAt)).limit(opts.limit ?? 200);
  }

  async updateRun(id: string, patch: Partial<Omit<RunRow, 'id' | 'createdAt'>>): Promise<RunRow> {
    const [row] = await this.db
      .update(runs)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(runs.id, id))
      .returning();
    return must(row);
  }

  /** Hide every finished run from the Runs list; returns how many were cleared. */
  async clearFinishedRuns(): Promise<number> {
    const rows = await this.db
      .update(runs)
      .set({ clearedAt: new Date() })
      .where(and(inArray(runs.stage, FINAL_STAGES), isNull(runs.clearedAt)))
      .returning({ id: runs.id });
    return rows.length;
  }

  /** Increment the job epoch and return the new value. */
  async bumpJobEpoch(id: string): Promise<number> {
    const [row] = await this.db
      .update(runs)
      .set({ jobEpoch: sql`${runs.jobEpoch} + 1`, updatedAt: new Date() })
      .where(eq(runs.id, id))
      .returning({ jobEpoch: runs.jobEpoch });
    return must(row).jobEpoch;
  }

  async addRunUsage(
    id: string,
    u: {
      costUsd: number;
      durationMs: number;
      turns: number;
      inputTokens: number;
      outputTokens: number;
    },
  ): Promise<RunRow> {
    const [row] = await this.db
      .update(runs)
      .set({
        costUsd: sql`${runs.costUsd} + ${u.costUsd}`,
        durationMs: sql`${runs.durationMs} + ${Math.round(u.durationMs)}`,
        turns: sql`${runs.turns} + ${Math.round(u.turns)}`,
        inputTokens: sql`${runs.inputTokens} + ${Math.round(u.inputTokens)}`,
        outputTokens: sql`${runs.outputTokens} + ${Math.round(u.outputTokens)}`,
        updatedAt: new Date(),
      })
      .where(eq(runs.id, id))
      .returning();
    return must(row);
  }

  async totalCostUsd(): Promise<number> {
    const r = await this.db
      .select({ c: sql<number>`coalesce(sum(${runs.costUsd}), 0)::float` })
      .from(runs);
    return r[0]?.c ?? 0;
  }

  // ---------- gates ----------

  async openGate(runId: string, gate: Gate): Promise<GateRow> {
    const [row] = await this.db.insert(gates).values({ id: ulid(), runId, gate }).returning();
    return must(row);
  }

  async getOpenGate(runId: string, gate: Gate): Promise<GateRow | undefined> {
    return (
      await this.db
        .select()
        .from(gates)
        .where(and(eq(gates.runId, runId), eq(gates.gate, gate), eq(gates.status, 'open')))
    )[0];
  }

  async decideGate(
    id: string,
    decision: 'approved' | 'rejected',
    comment: string | null,
    comments: InlineComment[],
  ): Promise<GateRow> {
    const [row] = await this.db
      .update(gates)
      .set({ status: decision, comment, comments, decidedAt: new Date() })
      .where(and(eq(gates.id, id), eq(gates.status, 'open')))
      .returning();
    return must(row, 'gate is not open');
  }

  async listGates(runId: string): Promise<GateRow[]> {
    return this.db.select().from(gates).where(eq(gates.runId, runId)).orderBy(asc(gates.openedAt));
  }

  /** Most recent rejection of a gate, used as feedback for the next attempt. */
  async lastRejection(runId: string, gate: Gate): Promise<GateRow | undefined> {
    return (
      await this.db
        .select()
        .from(gates)
        .where(and(eq(gates.runId, runId), eq(gates.gate, gate), eq(gates.status, 'rejected')))
        .orderBy(desc(gates.decidedAt))
        .limit(1)
    )[0];
  }

  // ---------- artifacts ----------

  async addArtifact(input: {
    runId: string;
    kind: ArtifactKind;
    title: string;
    stage: Stage;
    content: string;
  }): Promise<ArtifactRow> {
    const [row] = await this.db
      .insert(artifacts)
      .values({ id: ulid(), ...input })
      .returning();
    return must(row);
  }

  async getArtifact(id: string): Promise<ArtifactRow | undefined> {
    return (await this.db.select().from(artifacts).where(eq(artifacts.id, id)))[0];
  }

  async listArtifacts(runId: string): Promise<ArtifactRow[]> {
    return this.db
      .select()
      .from(artifacts)
      .where(eq(artifacts.runId, runId))
      .orderBy(asc(artifacts.createdAt), asc(artifacts.id));
  }

  async latestArtifact(runId: string, kind: ArtifactKind): Promise<ArtifactRow | undefined> {
    return (
      await this.db
        .select()
        .from(artifacts)
        .where(and(eq(artifacts.runId, runId), eq(artifacts.kind, kind)))
        .orderBy(desc(artifacts.id))
        .limit(1)
    )[0];
  }

  // ---------- events ----------

  async appendEvent(e: FactoryEvent): Promise<void> {
    await this.db.insert(events).values({
      id: e.id,
      ts: new Date(e.ts),
      runId: e.runId ?? null,
      projectId: e.projectId ?? null,
      agentId: e.agentId ?? null,
      type: e.type,
      data: e.data,
    });
  }

  /** Events after `afterId` (exclusive), oldest first. */
  async eventsAfter(afterId: string | null, opts: { runId?: string; limit?: number } = {}) {
    const conds = [];
    if (afterId) conds.push(gt(events.id, afterId));
    if (opts.runId) conds.push(eq(events.runId, opts.runId));
    const rows = await this.db
      .select()
      .from(events)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(events.id))
      .limit(opts.limit ?? 5000);
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts.toISOString(),
      ...(r.runId && { runId: r.runId }),
      ...(r.projectId && { projectId: r.projectId }),
      ...(r.agentId && { agentId: r.agentId }),
      type: r.type,
      data: r.data,
    }));
  }

  // ---------- notifications ----------

  async addNotification(input: {
    runId: string | null;
    kind: NotificationKind;
    title: string;
  }): Promise<NotificationDto> {
    const [row] = await this.db
      .insert(notifications)
      .values({ id: ulid(), ...input })
      .returning();
    return notificationDto(must(row));
  }

  async listNotifications(opts: { unreadOnly?: boolean } = {}): Promise<NotificationDto[]> {
    const q = this.db.select().from(notifications);
    const rows = await (opts.unreadOnly ? q.where(eq(notifications.read, false)) : q)
      .orderBy(desc(notifications.id))
      .limit(200);
    return rows.map(notificationDto);
  }

  async clearNotifications(): Promise<void> {
    await this.db.delete(notifications);
  }

  async markNotificationsRead(ids: string[] | 'all'): Promise<void> {
    const q = this.db.update(notifications).set({ read: true });
    await (ids === 'all' ? q : q.where(inArray(notifications.id, ids)));
  }

  // ---------- ports ----------

  async portOwner(owner: string): Promise<number | undefined> {
    return (await this.db.select().from(ports).where(eq(ports.owner, owner)))[0]?.port;
  }

  async usedPorts(): Promise<Set<number>> {
    return new Set((await this.db.select({ p: ports.port }).from(ports)).map((r) => r.p));
  }

  /** Claim a port; returns false if it was taken concurrently. */
  async claimPort(port: number, owner: string): Promise<boolean> {
    const rows = await this.db
      .insert(ports)
      .values({ port, owner })
      .onConflictDoNothing()
      .returning({ port: ports.port });
    return rows.length === 1;
  }

  async releasePort(owner: string): Promise<void> {
    await this.db.delete(ports).where(eq(ports.owner, owner));
  }

  // ---------- deployments ----------

  async addDeployment(input: Omit<DeploymentRow, 'id' | 'createdAt'>): Promise<DeploymentRow> {
    const [row] = await this.db
      .insert(deployments)
      .values({ id: ulid(), ...input })
      .returning();
    return must(row);
  }

  async listDeployments(): Promise<DeploymentRow[]> {
    return this.db.select().from(deployments).orderBy(desc(deployments.createdAt));
  }

  async setDeploymentStatus(id: string, status: DeploymentRow['status']): Promise<void> {
    await this.db.update(deployments).set({ status }).where(eq(deployments.id, id));
  }

  async markProjectDeploymentsStopped(projectId: string, exceptId: string): Promise<void> {
    await this.db
      .update(deployments)
      .set({ status: 'stopped' })
      .where(
        and(
          eq(deployments.projectId, projectId),
          sql`${deployments.id} <> ${exceptId}`,
          eq(deployments.status, 'running'),
        ),
      );
  }

  // ---------- secrets ----------

  async putSecret(projectId: string, name: string, ciphertext: string): Promise<void> {
    await this.db
      .insert(secrets)
      .values({ id: ulid(), projectId, name, ciphertext })
      .onConflictDoUpdate({ target: [secrets.projectId, secrets.name], set: { ciphertext } });
  }

  async listSecrets(projectId: string): Promise<{ name: string; ciphertext: string }[]> {
    return this.db
      .select({ name: secrets.name, ciphertext: secrets.ciphertext })
      .from(secrets)
      .where(eq(secrets.projectId, projectId));
  }

  async deleteSecret(projectId: string, name: string): Promise<void> {
    await this.db
      .delete(secrets)
      .where(and(eq(secrets.projectId, projectId), eq(secrets.name, name)));
  }

  // ---------- kv ----------

  async getKv<T>(key: string): Promise<T | undefined> {
    return (await this.db.select().from(kv).where(eq(kv.key, key)))[0]?.value as T | undefined;
  }

  /** Set a value; `null` or `undefined` deletes the key. */
  async setKv(key: string, value: unknown): Promise<void> {
    if (value === null || value === undefined) {
      await this.db.delete(kv).where(eq(kv.key, key));
      return;
    }
    await this.db
      .insert(kv)
      .values({ key, value })
      .onConflictDoUpdate({ target: kv.key, set: { value, updatedAt: new Date() } });
  }

  // ---------- helpers ----------

  /** Runs not finished; used on boot to restore actors. */
  async unfinishedRuns(): Promise<RunRow[]> {
    return this.db
      .select()
      .from(runs)
      .where(notInArray(runs.stage, FINAL_STAGES))
      .orderBy(asc(runs.createdAt));
  }

  async unreadCount(): Promise<number> {
    const r = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(eq(notifications.read, false));
    return r[0]?.n ?? 0;
  }
}

// ---------- DTO mappers ----------

export function projectDto(p: ProjectRow, hasCode = p.repoUrl !== null): ProjectDto {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    color: p.color,
    repoUrl: p.repoUrl,
    gitProvider: p.gitProvider,
    hasCode,
    createdAt: p.createdAt.toISOString(),
  };
}

export function runDto(r: RunRow, previewHost: string | null): RunDto {
  return {
    id: r.id,
    projectId: r.projectId,
    title: r.title,
    kind: r.kind,
    input: r.input,
    stage: r.stage as Stage,
    resumeStage: (r.resumeStage as Stage | null) ?? null,
    pausedReason: r.pausedReason,
    branch: r.branch,
    previewUrl:
      r.previewPort && previewHost ? `http://${previewHost}:${String(r.previewPort)}` : null,
    prUrl: r.prUrl,
    usage: {
      costUsd: r.costUsd,
      durationMs: r.durationMs,
      turns: r.turns,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
    },
    clearedAt: r.clearedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function gateDto(g: GateRow): GateDto {
  return {
    id: g.id,
    runId: g.runId,
    gate: g.gate,
    status: g.status,
    comment: g.comment,
    comments: g.comments,
    openedAt: g.openedAt.toISOString(),
    decidedAt: g.decidedAt?.toISOString() ?? null,
  };
}

export function artifactDto(a: ArtifactRow): ArtifactDto {
  return {
    id: a.id,
    runId: a.runId,
    kind: a.kind as ArtifactKind,
    title: a.title,
    stage: a.stage as Stage,
    content: a.content,
    createdAt: a.createdAt.toISOString(),
  };
}

export function deploymentDto(d: DeploymentRow): DeploymentDto {
  return {
    id: d.id,
    projectId: d.projectId,
    runId: d.runId,
    url: d.url,
    port: d.port,
    status: d.status,
    createdAt: d.createdAt.toISOString(),
  };
}

function notificationDto(n: typeof notifications.$inferSelect): NotificationDto {
  return {
    id: n.id,
    runId: n.runId,
    kind: n.kind as NotificationKind,
    title: n.title,
    read: n.read,
    createdAt: n.createdAt.toISOString(),
  };
}

function must<T>(row: T | undefined, message = 'row not found'): T {
  if (row === undefined) throw new Error(message);
  return row;
}

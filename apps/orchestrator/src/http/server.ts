import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  AnswerQuestionsRequest,
  CreateProjectRequest,
  CreateRunRequest,
  Gate,
  GateCheck,
  SettingsDto,
  GateDecisionRequest,
  type FactoryEvent,
  type RunDetailDto,
  type TestSummary,
  type UsageDto,
} from '@pixel-atelier/events';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z, ZodError } from 'zod';

import type { AgentRoster } from '../agents/roster.js';
import {
  artifactDto,
  deploymentDto,
  gateDto,
  projectDto,
  runDto,
  type ProjectRow,
  type Store,
} from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import {
  InvalidTransitionError,
  NotFoundError,
  gateCheckKey,
  type PipelineEngine,
} from '../pipeline/engine.js';
import { loadRounds } from '../pipeline/questions.js';
import type { JobQueue } from '../scheduler/queue.js';
import type { DeployService } from '../services/deploy.js';
import type { ProjectService } from '../services/projects.js';
import type { SettingsService } from '../services/settings.js';
import type { UsageState } from '../usage/usage.js';

export type ServerDeps = {
  store: Store;
  engine: PipelineEngine;
  bus: EventBus;
  roster: AgentRoster;
  usage: UsageState;
  queue: JobQueue;
  runtimeMode: UsageDto['runtime'];
  concurrency: number;
  /** Host or IP used in preview and app URLs (NFR-012). */
  publicHost: string;
  /** Whether the factory has a project's code (a local copy counts); default: it has a repo. */
  hasCode?: (project: ProjectRow) => Promise<boolean>;
  settings?: SettingsService;
  projects?: ProjectService;
  /** The deployed apps: live status and relaunch. */
  apps?: Pick<DeployService, 'status' | 'relaunch'>;
  /** Where QA screenshots are kept, one folder per run. */
  evidenceDir?: string;
  /** Where the PM's pictures for its questions are kept, one folder per run (FR-033). */
  questionsDir?: string;
  /** Called with every unexpected error a request hits (answered with a 500). */
  onError?: (err: unknown, url: string) => void;
  /** Extra routes (secrets, deployments actions) registered by later services. */
  extend?: (app: FastifyInstance) => void;
  logger?: boolean;
  /** SSE heartbeat interval. */
  heartbeatMs?: number;
};

const IdParams = z.object({ id: z.string().min(1) });

const QUESTION_FILE_TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  html: 'text/html; charset=utf-8',
};
/** An SVG opened on its own runs no script and loads nothing. */
const IMAGE_VISUAL_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
/**
 * A PM's HTML page: its own inline styles and scripts (for charts) in an opaque origin, with no
 * network, forms, popups or navigation of the dashboard.
 */
const HTML_VISUAL_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "form-action 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts',
].join('; ');

export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? false,
    bodyLimit: 1_000_000,
    // Live streams (SSE) never end by themselves; without this, close() waits for them forever.
    forceCloseConnections: true,
  });
  const { store, engine } = deps;

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: 'invalid request', details: err.issues });
    }
    if (err instanceof NotFoundError) return reply.status(404).send({ error: err.message });
    if (err instanceof InvalidTransitionError)
      return reply.status(409).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: (err as Error).message });
    app.log.error(err);
    deps.onError?.(err, req.url);
    return reply.status(500).send({ error: 'internal error' });
  });

  app.get('/api/health', () => ({ ok: true }));

  // ---------- projects ----------

  const hasCode = deps.hasCode ?? ((p: ProjectRow) => Promise.resolve(p.repoUrl !== null));
  const project = async (p: ProjectRow) => projectDto(p, await hasCode(p));

  app.get('/api/projects', async () => Promise.all((await store.listProjects()).map(project)));

  app.post('/api/projects', async (req, reply) => {
    const body = CreateProjectRequest.parse(req.body);
    if (body.repoUrl && (await store.findProjectByRepo(body.repoUrl))) {
      return reply.status(409).send({ error: 'a project already uses that repository' });
    }
    const row = await store.createProject({ name: body.name, repoUrl: body.repoUrl ?? null });
    await deps.bus.emit(
      'project.created',
      { name: row.name, ...(row.repoUrl && { repoUrl: row.repoUrl }) },
      { projectId: row.id },
    );
    return reply.status(201).send(await project(row));
  });

  app.delete('/api/projects/:id', async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    if (!deps.projects) return reply.status(501).send({ error: 'not available' });
    await deps.projects.delete(id);
    return reply.status(204).send();
  });

  // ---------- deployed apps ----------

  app.get('/api/projects/:id/app', async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    if (!deps.apps) return reply.status(501).send({ error: 'not available' });
    return deps.apps.status(id);
  });

  app.post('/api/projects/:id/app/relaunch', async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    if (!deps.apps) return reply.status(501).send({ error: 'not available' });
    const deploying = (await store.listRuns({ activeOnly: true })).find(
      (r) => r.projectId === id && r.stage === 'deploy',
    );
    if (deploying) {
      return reply
        .status(409)
        .send({ error: `"${deploying.title}" is deploying this app right now` });
    }
    const before = await deps.apps.status(id);
    if (before.relaunching) return reply.status(409).send({ error: 'Already relaunching' });
    deps.apps.relaunch(id).catch(() => undefined);
    return reply.status(202).send(await deps.apps.status(id));
  });

  // ---------- settings ----------

  app.get('/api/settings', async (_req, reply) => {
    if (!deps.settings) return reply.status(501).send({ error: 'not available' });
    return deps.settings.get();
  });

  app.put('/api/settings', async (req, reply) => {
    if (!deps.settings) return reply.status(501).send({ error: 'not available' });
    return deps.settings.put(SettingsDto.parse(req.body));
  });

  // ---------- runs ----------

  app.get('/api/runs', async (req) => {
    const q = z.object({ active: z.enum(['1', 'true']).optional() }).parse(req.query);
    const rows = await store.listRuns({ activeOnly: q.active !== undefined });
    return rows.map((r) => runDto(r, deps.publicHost));
  });

  app.post('/api/runs', async (req, reply) => {
    const body = CreateRunRequest.parse(req.body);
    const run = await engine.createRun(body);
    return reply.status(201).send(runDto(run, deps.publicHost));
  });

  app.get('/api/runs/:id', async (req): Promise<RunDetailDto> => {
    const { id } = IdParams.parse(req.params);
    const run = await store.getRun(id);
    if (!run) throw new NotFoundError('run not found');
    const projectRow = await store.getProject(run.projectId);
    if (!projectRow) throw new NotFoundError('project not found');
    const [gates, artifacts] = await Promise.all([store.listGates(id), store.listArtifacts(id)]);
    const testsArtifact = [...artifacts].reverse().find((a) => a.kind === 'tests');
    const gateChecks: RunDetailDto['gateChecks'] = {};
    for (const gate of Gate.options) {
      const check = GateCheck.safeParse(await store.getKv(gateCheckKey(id, gate)));
      if (check.success) gateChecks[gate] = check.data;
    }
    return {
      ...runDto(run, deps.publicHost),
      project: await project(projectRow),
      gates: gates.map(gateDto),
      questions: await loadRounds(store, id),
      artifacts: artifacts.map((a) => ({
        id: a.id,
        runId: a.runId,
        kind: artifactDto(a).kind,
        title: a.title,
        stage: artifactDto(a).stage,
        createdAt: a.createdAt.toISOString(),
      })),
      tests: testsArtifact ? parseTestSummary(testsArtifact.content) : null,
      gateChecks,
    };
  });

  app.get('/api/runs/:id/evidence/:file', async (req, reply) => {
    const p = z
      .object({
        id: z.string().regex(/^[0-9A-Z]{26}$/),
        file: z.string().regex(/^[a-z0-9-]+\.png$/),
      })
      .safeParse(req.params);
    if (!p.success || !deps.evidenceDir) throw new NotFoundError('not found');
    const data = await readFile(join(deps.evidenceDir, p.data.id, p.data.file)).catch(() => null);
    if (!data) throw new NotFoundError('not found');
    return reply
      .header('content-type', 'image/png')
      .header('cache-control', 'private, max-age=86400, immutable')
      .send(data);
  });

  // The PM's pictures are agent-made, so nothing in them may run with the dashboard's rights:
  // images are only shown as <img>, and pages are sandboxed with no network (ADR-0011).
  app.get('/api/runs/:id/questions/:file', async (req, reply) => {
    const p = z
      .object({
        id: z.string().regex(/^[0-9A-Z]{26}$/),
        file: z.string().regex(/^r[0-9]{1,2}-[a-z0-9][a-z0-9-]{0,60}\.(svg|png|jpg|html)$/),
      })
      .safeParse(req.params);
    if (!p.success || !deps.questionsDir) throw new NotFoundError('not found');
    const data = await readFile(join(deps.questionsDir, p.data.id, p.data.file)).catch(() => null);
    if (!data) throw new NotFoundError('not found');
    const ext = p.data.file.slice(p.data.file.lastIndexOf('.') + 1);
    const type = QUESTION_FILE_TYPES[ext] ?? 'application/octet-stream';
    return reply
      .header('content-type', type)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', ext === 'html' ? HTML_VISUAL_CSP : IMAGE_VISUAL_CSP)
      .header('cache-control', 'private, max-age=86400, immutable')
      .send(data);
  });

  app.post('/api/runs/:id/answers', async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = AnswerQuestionsRequest.parse(req.body);
    return runDto(await engine.answerQuestions(id, body), deps.publicHost);
  });

  app.get('/api/runs/:id/artifacts/:artifactId', async (req) => {
    const p = z.object({ id: z.string(), artifactId: z.string() }).parse(req.params);
    const a = await store.getArtifact(p.artifactId);
    if (a?.runId !== p.id) throw new NotFoundError('artifact not found');
    return artifactDto(a);
  });

  app.get('/api/runs/:id/events', async (req) => {
    const { id } = IdParams.parse(req.params);
    return store.eventsAfter(null, { runId: id });
  });

  app.post('/api/runs/:id/gates/:gate', async (req) => {
    const p = z.object({ id: z.string(), gate: Gate }).parse(req.params);
    const body = GateDecisionRequest.parse(req.body);
    return runDto(await engine.decideGate(p.id, p.gate, body), deps.publicHost);
  });

  app.post('/api/runs/:id/pause', async (req) => {
    const { id } = IdParams.parse(req.params);
    return runDto(await engine.pause(id), deps.publicHost);
  });

  app.post('/api/runs/:id/resume', async (req) => {
    const { id } = IdParams.parse(req.params);
    return runDto(await engine.resume(id), deps.publicHost);
  });

  app.post('/api/runs/clear', async () => ({ cleared: await store.clearFinishedRuns() }));

  app.post('/api/runs/:id/stop', async (req) => {
    const { id } = IdParams.parse(req.params);
    return runDto(await engine.stop(id), deps.publicHost);
  });

  // ---------- notifications (FR-019) ----------

  app.get('/api/notifications', async (req) => {
    const q = z.object({ unread: z.enum(['1', 'true']).optional() }).parse(req.query);
    return store.listNotifications({ unreadOnly: q.unread !== undefined });
  });

  app.delete('/api/notifications', async (_req, reply) => {
    await store.clearNotifications();
    return reply.status(204).send();
  });

  app.post('/api/notifications/read', async (req) => {
    const body = z
      .object({ ids: z.union([z.array(z.string()).max(500), z.literal('all')]) })
      .parse(req.body);
    await store.markNotificationsRead(body.ids);
    return { ok: true };
  });

  // ---------- office ----------

  app.get('/api/agents', () => deps.roster.list());

  app.get('/api/usage', async (): Promise<UsageDto> => {
    const limit = deps.usage.activeLimit();
    return {
      runtime: deps.runtimeMode,
      concurrency: deps.concurrency,
      activeRuns: engine.activeRunIds().length,
      queueLength: await deps.queue.size('stage'),
      limitHit: limit !== null,
      resetsAt: limit?.toISOString() ?? null,
      totalCostUsd: await store.totalCostUsd(),
    };
  });

  app.get('/api/deployments', async () => (await store.listDeployments()).map(deploymentDto));

  // ---------- event stream (FR-022) ----------

  app.get('/api/events', async (req, reply) => {
    const q = z
      .object({ after: z.string().optional(), runId: z.string().optional() })
      .parse(req.query);
    const header = req.headers['last-event-id'];
    const after = (typeof header === 'string' && header) || q.after || null;
    await streamEvents(reply, deps, after, q.runId ?? null);
  });

  deps.extend?.(app);
  return app;
}

async function streamEvents(
  reply: FastifyReply,
  deps: ServerDeps,
  after: string | null,
  runId: string | null,
): Promise<void> {
  reply.hijack();
  const res = reply.raw;
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 2000\n\n');

  let lastId = after ?? '';
  const write = (e: FactoryEvent) => {
    if (e.id <= lastId) return;
    if (runId && e.runId !== runId) return;
    lastId = e.id;
    res.write(`id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  };

  // Buffer live events while replaying the log so nothing is lost or duplicated.
  const buffered: FactoryEvent[] = [];
  let replaying = true;
  const unsubscribe = deps.bus.subscribe((e) => {
    if (replaying) buffered.push(e);
    else write(e);
  });
  const heartbeat = setInterval(() => res.write(': ping\n\n'), deps.heartbeatMs ?? 15_000);
  const close = () => {
    clearInterval(heartbeat);
    unsubscribe();
  };
  res.on('close', close);

  try {
    // When a client connects fresh, send only recent history (the office rebuilds from the API).
    const backlog = await deps.store.eventsAfter(after, {
      ...(runId && { runId }),
      limit: after ? 5000 : 0,
    });
    for (const e of backlog) write(e as FactoryEvent);
  } finally {
    replaying = false;
    for (const e of buffered) write(e);
  }
}

function parseTestSummary(content: string): TestSummary | null {
  try {
    const v = JSON.parse(content) as Partial<TestSummary>;
    return {
      passed: v.passed ?? 0,
      failed: v.failed ?? 0,
      skipped: v.skipped ?? 0,
      durationMs: v.durationMs ?? 0,
      coveragePercent: v.coveragePercent ?? null,
    };
  } catch {
    return null;
  }
}

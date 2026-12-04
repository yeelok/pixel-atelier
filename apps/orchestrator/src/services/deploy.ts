import { chmod, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AppStatusDto } from '@pixel-atelier/events';
import { AppManifest, MANIFEST_PATH } from '@pixel-atelier/roles';

import type { DeploymentRow, ProjectRow, RunRow, Store } from '../db/store.js';
import { InvalidTransitionError, NotFoundError } from '../pipeline/engine.js';
import type { EventBus } from '../events/bus.js';
import { waitHealthy, type ContainerManager } from '../sandbox/containers.js';
import type { GitService } from '../workspace/git.js';
import { checkUrl } from './preview.js';
import type { PortAllocator } from './ports.js';
import type { SecretsService } from './secrets.js';

export const appName = (slug: string) => `pa-app-${slug}`;

export type DeployResult =
  | { ok: true; url: string; port: number; internalUrl: string; checkUrl: string; commit: string }
  | { ok: false; reason: string };

export type RelaunchResult = { ok: true; url: string } | { ok: false; reason: string };

/**
 * Deploys an approved app (FR-007): a clean checkout of the merged commit, run as a
 * restart-always container on the project's permanent port (NFR-012).
 */
export class DeployService {
  constructor(
    private readonly deps: {
      store: Store;
      bus: EventBus;
      git: Pick<GitService, 'export'>;
      ports: PortAllocator;
      containers: ContainerManager;
      secrets: Pick<SecretsService, 'env'>;
      appsDir: string;
      publicHost: string;
      healthTimeoutMs: number;
    },
  ) {}

  private readonly relaunching = new Set<string>();
  private readonly lastError = new Map<string, string>();

  async deploy(o: {
    run: RunRow;
    project: ProjectRow;
    ref: string;
    manifest: AppManifest;
    env: Record<string, string>;
    signal: AbortSignal;
  }): Promise<DeployResult> {
    const { store, bus, git, ports, containers } = this.deps;
    const dir = join(this.deps.appsDir, o.project.slug);
    const commit = await git.export(o.project.id, o.ref, dir);
    // The app container runs as the unprivileged runner user.
    await chmod(dir, 0o777);
    const port = await ports.acquire(`app:${o.project.id}`);
    const name = appName(o.project.slug);
    const health = await this.launch(
      { name, projectId: o.project.id, dir, port, manifest: o.manifest, env: o.env },
      o.signal,
    );
    const url = `http://${this.deps.publicHost}:${String(port)}`;
    if (!health.ok) {
      const logs = await containers.logs(name, 120);
      await store.addDeployment({
        projectId: o.project.id,
        runId: o.run.id,
        port,
        url,
        containerName: name,
        status: 'failed',
      });
      return { ok: false, reason: `Deploy failed (${health.reason}).\n\nApp logs:\n${logs}` };
    }
    const dep = await store.addDeployment({
      projectId: o.project.id,
      runId: o.run.id,
      port,
      url,
      containerName: name,
      status: 'running',
    });
    await store.markProjectDeploymentsStopped(o.project.id, dep.id);
    await bus.emit('deploy.succeeded', { url, port }, { runId: o.run.id, projectId: o.project.id });
    const internalUrl =
      containers.kind === 'docker'
        ? `http://${name}:${String(o.manifest.port)}`
        : `http://127.0.0.1:${String(port)}`;
    return {
      ok: true,
      url,
      port,
      internalUrl,
      checkUrl: checkUrl(containers.kind, url, port),
      commit,
    };
  }

  /** Whether the project's deployed app answers its health path right now. */
  async status(projectId: string): Promise<AppStatusDto> {
    const { project, deployment } = await this.current(projectId);
    return {
      url: deployment.url,
      up: await this.answers(project, deployment),
      relaunching: this.relaunching.has(projectId),
      error: this.lastError.get(projectId) ?? null,
    };
  }

  /**
   * Start the deployed app again from the commit already on disk, on the same port. For when it
   * stopped: a crash, a reboot, or (with local processes) a restart of the orchestrator.
   */
  async relaunch(projectId: string, signal?: AbortSignal): Promise<RelaunchResult> {
    if (this.relaunching.has(projectId)) {
      throw new InvalidTransitionError('This app is already being relaunched');
    }
    this.relaunching.add(projectId);
    this.lastError.delete(projectId);
    try {
      const { project, deployment } = await this.current(projectId);
      const manifest = await this.readManifest(project);
      const port = await this.deps.ports.acquire(`app:${project.id}`);
      const name = appName(project.slug);
      const health = await this.launch(
        {
          name,
          projectId: project.id,
          dir: join(this.deps.appsDir, project.slug),
          port,
          manifest,
          env: await this.deps.secrets.env(project.id),
        },
        signal,
      );
      if (!health.ok) {
        const logs = await this.deps.containers.logs(name, 120);
        const reason = `The app did not come back (${health.reason}).\n\nApp logs:\n${logs}`;
        this.lastError.set(projectId, reason.slice(0, 6000));
        return { ok: false, reason };
      }
      return { ok: true, url: deployment.url };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.lastError.set(projectId, reason);
      return { ok: false, reason };
    } finally {
      this.relaunching.delete(projectId);
    }
  }

  /** Relaunch every deployed app that is not running, e.g. after the orchestrator restarted. */
  async relaunchStopped(log: (msg: string, data: Record<string, unknown>) => void): Promise<void> {
    const live = (await this.deps.store.listDeployments()).filter((d) => d.status === 'running');
    for (const d of live) {
      const project = await this.deps.store.getProject(d.projectId);
      if (!project || (await this.answers(project, d))) continue;
      const result = await this.relaunch(project.id);
      log(result.ok ? 'relaunched app' : 'could not relaunch app', {
        project: project.slug,
        ...(result.ok ? { url: result.url } : { reason: result.reason.slice(0, 500) }),
      });
    }
  }

  /** Probe the app's own address, whoever started it (e.g. a process left by a crash). */
  private async answers(project: ProjectRow, deployment: DeploymentRow): Promise<boolean> {
    const manifest = await this.readManifest(project).catch(() => null);
    return this.deps.containers.probe(
      appName(project.slug),
      manifest?.port ?? deployment.port,
      deployment.port,
      manifest?.healthPath ?? '/',
    );
  }

  private async current(
    projectId: string,
  ): Promise<{ project: ProjectRow; deployment: DeploymentRow }> {
    const project = await this.deps.store.getProject(projectId);
    if (!project) throw new NotFoundError('project not found');
    const deployment = (await this.deps.store.listDeployments()).find(
      (d) => d.projectId === projectId && d.status === 'running',
    );
    if (!deployment) throw new NotFoundError('This project has no deployed app');
    return { project, deployment };
  }

  private async readManifest(project: ProjectRow): Promise<AppManifest> {
    const raw = await readFile(join(this.deps.appsDir, project.slug, MANIFEST_PATH), 'utf8');
    return AppManifest.parse(JSON.parse(raw));
  }

  private async launch(
    o: {
      name: string;
      projectId: string;
      dir: string;
      port: number;
      manifest: AppManifest;
      env: Record<string, string>;
    },
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; reason: string }> {
    const { containers } = this.deps;
    const command = [o.manifest.install, o.manifest.build, o.manifest.start]
      .filter(Boolean)
      .join(' && ');
    try {
      await containers.start({
        name: o.name,
        dir: o.dir,
        command,
        env: { NODE_ENV: 'production', ...o.env },
        hostPort: o.port,
        containerPort: o.manifest.port,
        restart: true,
        labels: { 'pixel-atelier.kind': 'app', 'pixel-atelier.project': o.projectId },
      });
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
    return waitHealthy(
      containers,
      {
        name: o.name,
        containerPort: o.manifest.port,
        hostPort: o.port,
        path: o.manifest.healthPath,
      },
      { timeoutMs: this.deps.healthTimeoutMs, ...(signal && { signal }) },
    );
  }
}

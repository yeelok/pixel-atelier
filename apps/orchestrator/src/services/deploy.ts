import { chmod } from 'node:fs/promises';
import { join } from 'node:path';

import type { AppManifest } from '@pixel-atelier/roles';

import type { ProjectRow, RunRow, Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import { waitHealthy, type ContainerManager } from '../sandbox/containers.js';
import type { GitService } from '../workspace/git.js';
import { checkUrl } from './preview.js';
import type { PortAllocator } from './ports.js';

export const appName = (slug: string) => `pa-app-${slug}`;

export type DeployResult =
  | { ok: true; url: string; port: number; internalUrl: string; checkUrl: string; commit: string }
  | { ok: false; reason: string };

/**
 * Deploys an approved app (FR-007): a clean checkout of the merged commit, run as a
 * restart-always container on the project's permanent port (NFR-012).
 */
export class DeployService {
  constructor(
    private readonly deps: {
      store: Store;
      bus: EventBus;
      git: GitService;
      ports: PortAllocator;
      containers: ContainerManager;
      appsDir: string;
      publicHost: string;
      healthTimeoutMs: number;
    },
  ) {}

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
    const command = [o.manifest.install, o.manifest.build, o.manifest.start]
      .filter(Boolean)
      .join(' && ');
    await containers.start({
      name,
      dir,
      command,
      env: { NODE_ENV: 'production', ...o.env },
      hostPort: port,
      containerPort: o.manifest.port,
      restart: true,
      labels: { 'pixel-atelier.kind': 'app', 'pixel-atelier.project': o.project.id },
    });
    const health = await waitHealthy(
      containers,
      { name, containerPort: o.manifest.port, hostPort: port, path: o.manifest.healthPath },
      { timeoutMs: this.deps.healthTimeoutMs, signal: o.signal },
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
}

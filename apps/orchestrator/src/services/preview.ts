import type { Stage } from '@pixel-atelier/events';
import type { AppManifest } from '@pixel-atelier/roles';

import type { RunRow, Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import type { LifecycleHook } from '../pipeline/engine.js';
import { waitHealthy, type ContainerManager } from '../sandbox/containers.js';
import type { PortAllocator } from './ports.js';

export const previewName = (runId: string) => `pa-preview-${runId.toLowerCase()}`;

/**
 * Where the orchestrator itself reaches an app, for QA evidence: the loopback address for local
 * processes (\`localhost\` may resolve to IPv6 while the app listens on IPv4), else the public URL.
 */
export function checkUrl(kind: ContainerManager['kind'], url: string, port: number): string {
  return kind === 'docker' ? url : `http://127.0.0.1:${String(port)}`;
}

/**
 * The app under review, running for the release gate (FR-014). Started at the end of review,
 * removed as soon as the run leaves the release gate.
 */
export class PreviewService implements LifecycleHook {
  constructor(
    private readonly deps: {
      store: Store;
      bus: EventBus;
      ports: PortAllocator;
      containers: ContainerManager;
      publicHost: string;
      healthTimeoutMs: number;
    },
  ) {}

  async start(o: {
    run: RunRow;
    workspaceDir: string;
    manifest: AppManifest;
    env: Record<string, string>;
    signal: AbortSignal;
  }): Promise<
    | { ok: true; url: string; port: number; internalUrl: string; checkUrl: string }
    | { ok: false; reason: string }
  > {
    const { store, bus, ports, containers } = this.deps;
    const name = previewName(o.run.id);
    const port = await ports.acquire(`preview:${o.run.id}`);
    // Install and build already ran in verification; the workspace has node_modules.
    const command = [o.manifest.build, o.manifest.start].filter(Boolean).join(' && ');
    try {
      await containers.start({
        name,
        dir: o.workspaceDir,
        command,
        env: { NODE_ENV: 'production', ...o.env },
        hostPort: port,
        containerPort: o.manifest.port,
        restart: false,
        labels: { 'pixel-atelier.kind': 'preview', 'pixel-atelier.run': o.run.id },
        ...(o.manifest.service && { service: o.manifest.service }),
      });
    } catch (err) {
      // e.g. the app's Dockerfile does not build: the Engineer gets the output.
      await this.stop(o.run.id);
      return {
        ok: false,
        reason: `Preview failed to start.\n\n${err instanceof Error ? err.message : String(err)}`,
      };
    }
    const health = await waitHealthy(
      containers,
      { name, containerPort: o.manifest.port, hostPort: port, path: o.manifest.healthPath },
      { timeoutMs: this.deps.healthTimeoutMs, signal: o.signal },
    );
    if (!health.ok) {
      const logs = await containers.logs(name, 80);
      await this.stop(o.run.id);
      return { ok: false, reason: `Preview failed to start (${health.reason}).\n\n${logs}` };
    }
    await store.updateRun(o.run.id, { previewPort: port });
    const url = `http://${this.deps.publicHost}:${String(port)}`;
    await bus.emit('preview.ready', { url, port }, { runId: o.run.id, projectId: o.run.projectId });
    // What agents use: on Docker they reach the app by name on the apps network.
    const internalUrl =
      containers.kind === 'docker'
        ? `http://${name}:${String(o.manifest.port)}`
        : `http://127.0.0.1:${String(port)}`;
    return { ok: true, url, port, internalUrl, checkUrl: checkUrl(containers.kind, url, port) };
  }

  async stop(runId: string): Promise<void> {
    await this.deps.containers.remove(previewName(runId));
    await this.deps.ports.release(`preview:${runId}`);
    const run = await this.deps.store.getRun(runId);
    if (run?.previewPort) await this.deps.store.updateRun(runId, { previewPort: null });
  }

  async onTransition(run: RunRow, from: Stage, to: Stage): Promise<void> {
    if (from === 'gate_release' || to === 'done' || to === 'failed') {
      await this.stop(run.id);
    }
  }
}

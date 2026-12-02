import { spawn, type ChildProcess } from 'node:child_process';

import type { ContainerManager, ContainerSpec } from './containers.js';

/**
 * Previews and apps as plain local processes. **Development only** (no isolation); the
 * orchestrator only uses it when `SANDBOX=local`.
 */
export class LocalContainers implements ContainerManager {
  readonly kind = 'local' as const;
  private procs = new Map<string, { child: ChildProcess; spec: ContainerSpec; log: string }>();

  start(spec: ContainerSpec): Promise<void> {
    this.stop(spec.name);
    const child = spawn('sh', ['-c', spec.command], {
      cwd: spec.dir,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...spec.env,
        PORT: String(spec.hostPort),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    const entry = { child, spec, log: '' };
    const append = (chunk: Buffer) => {
      entry.log = (entry.log + chunk.toString('utf8')).slice(-50_000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    this.procs.set(spec.name, entry);
    return Promise.resolve();
  }

  private stop(name: string): void {
    const p = this.procs.get(name);
    if (!p) return;
    this.procs.delete(name);
    if (p.child.exitCode === null && p.child.pid) {
      try {
        process.kill(-p.child.pid, 'SIGTERM');
      } catch {
        p.child.kill('SIGTERM');
      }
    }
  }

  /** Stop every process this manager started (on shutdown: local apps don't outlive the orchestrator). */
  stopAll(): void {
    for (const name of [...this.procs.keys()]) this.stop(name);
  }

  remove(name: string): Promise<void> {
    this.stop(name);
    return Promise.resolve();
  }

  isRunning(name: string): Promise<boolean> {
    const p = this.procs.get(name);
    return Promise.resolve(p !== undefined && p.child.exitCode === null);
  }

  /** Locally the app listens on the host port directly. */
  async probe(
    _name: string,
    _containerPort: number,
    hostPort: number,
    path: string,
  ): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${String(hostPort)}${path}`, {
        signal: AbortSignal.timeout(4000),
      });
      return res.status < 400;
    } catch {
      return false;
    }
  }

  logs(name: string, tail: number): Promise<string> {
    const log = this.procs.get(name)?.log ?? '';
    return Promise.resolve(log.split('\n').slice(-tail).join('\n'));
  }

  list(label: string, value: string): Promise<string[]> {
    return Promise.resolve(
      [...this.procs.values()]
        .filter((p) => p.spec.labels[label] === value)
        .map((p) => p.spec.name),
    );
  }
}

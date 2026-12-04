import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { sep } from 'node:path';
import { promisify } from 'node:util';

import type { ContainerManager, ContainerSpec } from './containers.js';

const run = promisify(execFile);

/** Output of a command, or '' when it fails or is missing (lsof exits 1 when nothing matches). */
const out = (cmd: string, args: string[]) =>
  run(cmd, args).then(
    (r) => r.stdout,
    () => '',
  );

/** The processes listening on a TCP port, each with its working folder. */
async function listeners(port: number): Promise<{ pid: number; cwd: string }[]> {
  const pids = (await out('lsof', ['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-Fp']))
    .split('\n')
    .filter((l) => l.startsWith('p'))
    .map((l) => Number(l.slice(1)));
  return Promise.all(
    [...new Set(pids)].map(async (pid) => {
      const cwd = (await out('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']))
        .split('\n')
        .find((l) => l.startsWith('n'));
      return { pid, cwd: cwd ? cwd.slice(1) : '' };
    }),
  );
}

const real = (p: string) => realpath(p).catch(() => p);

/**
 * Previews and apps as plain local processes. **Development only** (no isolation); the
 * orchestrator only uses it when `SANDBOX=local`.
 */
export class LocalContainers implements ContainerManager {
  readonly kind = 'local' as const;
  private procs = new Map<string, { child: ChildProcess; spec: ContainerSpec; log: string }>();

  async start(spec: ContainerSpec): Promise<void> {
    this.stop(spec.name);
    if (spec.hostPort > 0) await this.freePort(spec.hostPort, spec.dir);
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
  }

  /**
   * Clear the port for a new start. A copy of this same app left running by an earlier
   * orchestrator (a crash, a forced stop) still answers there and would pass the new copy's
   * health check, so it is stopped: it is known by working in `dir`. Anything else on the port
   * is not ours to stop, and the start fails with who holds it.
   */
  private async freePort(port: number, dir: string): Promise<void> {
    const home = await real(dir);
    const deadline = Date.now() + 5000;
    let signal: NodeJS.Signals = 'SIGTERM';
    for (;;) {
      const held = await listeners(port);
      if (held.length === 0) return;
      const other = held.find((l) => l.cwd !== home && !l.cwd.startsWith(home + sep));
      if (other) {
        throw new Error(
          `Port ${String(port)} is in use by another program (pid ${String(other.pid)}${other.cwd ? `, in ${other.cwd}` : ''}). Stop it, then try again.`,
        );
      }
      if (Date.now() > deadline) {
        if (signal === 'SIGKILL') throw new Error(`Port ${String(port)} did not come free`);
        signal = 'SIGKILL';
      }
      for (const { pid } of held) {
        const group = Number((await out('ps', ['-o', 'pgid=', '-p', String(pid)])).trim());
        try {
          // The whole group, like stop(): the app and the npm or shell that started it.
          if (group > 1 && group !== process.pid) process.kill(-group, signal);
          else process.kill(pid, signal);
        } catch {
          // Already gone.
        }
      }
      await new Promise((r) => setTimeout(r, 200));
    }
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

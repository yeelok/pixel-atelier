/**
 * Long-lived containers: previews (FR-014) and deployed apps (FR-007).
 * Docker in production; plain processes for local development.
 */
export type ContainerSpec = {
  name: string;
  /** Directory mounted at /workspace (orchestrator's view of the path). */
  dir: string;
  /** Shell command run inside /workspace. */
  command: string;
  env: Record<string, string>;
  /** Host port → container port (NFR-012). */
  hostPort: number;
  containerPort: number;
  restart: boolean;
  labels: Record<string, string>;
  /** The compose service that serves the app, for apps with `compose.yaml` (ADR-0010). */
  service?: string;
};

export interface ContainerManager {
  readonly kind: 'docker' | 'dockerfile' | 'local' | 'fake';
  start(spec: ContainerSpec): Promise<void>;
  /**
   * Stop and remove; no error if missing. `keepData` keeps the app's data volumes (a deployed
   * compose app's database); otherwise they go too.
   */
  remove(name: string, opts?: { keepData?: boolean }): Promise<void>;
  isRunning(name: string): Promise<boolean>;
  /** One HTTP health probe of the app from inside its own network namespace. */
  probe(name: string, containerPort: number, hostPort: number, path: string): Promise<boolean>;
  logs(name: string, tail: number): Promise<string>;
  /** Names of managed containers with a label value (for cleanup on boot). */
  list(label: string, value: string): Promise<string[]>;
}

/** Poll a container until it answers its health path, it stops, or time runs out. */
export async function waitHealthy(
  containers: ContainerManager,
  spec: { name: string; containerPort: number; hostPort: number; path: string },
  opts: { timeoutMs: number; intervalMs?: number; signal?: AbortSignal },
): Promise<{ ok: boolean; reason: string }> {
  const deadline = Date.now() + opts.timeoutMs;
  const interval = opts.intervalMs ?? 3000;
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) return { ok: false, reason: 'aborted' };
    // Our own process first: once it has exited, an answer on the port is someone else's.
    if (!(await containers.isRunning(spec.name))) {
      return { ok: false, reason: 'the app process exited' };
    }
    if (await containers.probe(spec.name, spec.containerPort, spec.hostPort, spec.path)) {
      return { ok: true, reason: 'healthy' };
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  return {
    ok: false,
    reason: `no healthy response within ${String(Math.round(opts.timeoutMs / 1000))}s`,
  };
}

/** In-memory manager for tests: every start is "healthy" unless told otherwise. */
export class FakeContainers implements ContainerManager {
  readonly kind = 'fake' as const;
  readonly running = new Map<string, ContainerSpec>();
  healthy = true;
  readonly started: ContainerSpec[] = [];

  start(spec: ContainerSpec): Promise<void> {
    this.running.set(spec.name, spec);
    this.started.push(spec);
    return Promise.resolve();
  }
  remove(name: string): Promise<void> {
    this.running.delete(name);
    return Promise.resolve();
  }
  isRunning(name: string): Promise<boolean> {
    return Promise.resolve(this.running.has(name));
  }
  probe(name: string): Promise<boolean> {
    return Promise.resolve(this.healthy && this.running.has(name));
  }
  logs(): Promise<string> {
    return Promise.resolve('fake logs');
  }
  list(label: string, value: string): Promise<string[]> {
    return Promise.resolve(
      [...this.running.values()].filter((s) => s.labels[label] === value).map((s) => s.name),
    );
  }
}

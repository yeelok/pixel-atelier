import type { WorkStage } from '@pixel-atelier/events';

/** Work for one stage attempt of a run. `epoch` lets stale jobs be dropped. */
export type StageJob = { runId: string; stage: WorkStage; epoch: number };
/** Resume a run paused by a usage limit once the window resets. */
export type ResumeJob = { runId: string };

export type QueueName = 'stage' | 'resume';
export type QueueData = { stage: StageJob; resume: ResumeJob };

export type SendOptions = { startAfter?: Date; singletonKey?: string };

/**
 * Durable job queue (pg-boss in production, in-memory in tests and local dev).
 * The stage queue's concurrency is the number of agents working at once (NFR-009).
 */
export interface JobQueue {
  work<N extends QueueName>(
    name: N,
    concurrency: number,
    handler: (data: QueueData[N], signal: AbortSignal) => Promise<void>,
  ): Promise<void>;
  send<N extends QueueName>(name: N, data: QueueData[N], options?: SendOptions): Promise<void>;
  /** Jobs waiting (not active) in a queue. */
  size(name: QueueName): Promise<number>;
  stop(): Promise<void>;
}

type Pending = { data: unknown; startAfter: number; singletonKey: string | undefined };

/** Simple in-process queue with the same semantics as the pg-boss one. Not durable. */
export class InMemoryQueue implements JobQueue {
  private pending = new Map<QueueName, Pending[]>();
  private workers = new Map<
    QueueName,
    { concurrency: number; active: number; handler: (d: never, s: AbortSignal) => Promise<void> }
  >();
  private activeKeys = new Set<string>();
  private timers = new Set<NodeJS.Timeout>();
  private controller = new AbortController();
  private stopped = false;
  private inFlight = new Set<Promise<void>>();

  constructor(private readonly onError: (err: unknown) => void = () => undefined) {}

  work<N extends QueueName>(
    name: N,
    concurrency: number,
    handler: (data: QueueData[N], signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    this.workers.set(name, {
      concurrency,
      active: 0,
      handler: handler,
    });
    this.pump(name);
    return Promise.resolve();
  }

  send<N extends QueueName>(name: N, data: QueueData[N], options: SendOptions = {}): Promise<void> {
    const list = this.pending.get(name) ?? [];
    const key = options.singletonKey;
    if (
      key &&
      (list.some((p) => p.singletonKey === key) || this.activeKeys.has(`${name}:${key}`))
    ) {
      return Promise.resolve();
    }
    const startAfter = options.startAfter?.getTime() ?? 0;
    list.push({ data, startAfter, singletonKey: key });
    this.pending.set(name, list);
    const delay = startAfter - Date.now();
    if (delay > 0) {
      const t = setTimeout(() => {
        this.timers.delete(t);
        this.pump(name);
      }, delay);
      this.timers.add(t);
    }
    this.pump(name);
    return Promise.resolve();
  }

  size(name: QueueName): Promise<number> {
    return Promise.resolve(this.pending.get(name)?.length ?? 0);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.controller.abort();
    for (const t of this.timers) clearTimeout(t);
    await Promise.allSettled([...this.inFlight]);
  }

  /** Wait until no job is active or due (tests). */
  async idle(): Promise<void> {
    for (;;) {
      await Promise.allSettled([...this.inFlight]);
      await new Promise((r) => setImmediate(r));
      const due = [...this.pending.values()].some((l) => l.some((p) => p.startAfter <= Date.now()));
      if (this.inFlight.size === 0 && !due) return;
    }
  }

  private pump(name: QueueName): void {
    if (this.stopped) return;
    const worker = this.workers.get(name);
    const list = this.pending.get(name);
    if (!worker || !list) return;
    while (worker.active < worker.concurrency) {
      const idx = list.findIndex((p) => p.startAfter <= Date.now());
      if (idx < 0) return;
      const [job] = list.splice(idx, 1);
      if (!job) return;
      worker.active++;
      const key = job.singletonKey ? `${name}:${job.singletonKey}` : null;
      if (key) this.activeKeys.add(key);
      const p = worker
        .handler(job.data as never, this.controller.signal)
        .catch(this.onError)
        .finally(() => {
          worker.active--;
          if (key) this.activeKeys.delete(key);
          this.inFlight.delete(p);
          this.pump(name);
        });
      this.inFlight.add(p);
    }
  }
}

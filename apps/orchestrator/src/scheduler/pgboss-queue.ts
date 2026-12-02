import { PgBoss } from 'pg-boss';

import type { JobQueue, QueueData, QueueName, SendOptions } from './queue.js';

const QUEUE_NAMES: Record<QueueName, string> = {
  stage: 'pixel-atelier.stage',
  resume: 'pixel-atelier.resume',
};

/**
 * Durable queue on Postgres (ADR-0003). Stage jobs can run for hours (a long build loop), so
 * they get a long expiry; a crashed orchestrator's job is retried after it expires, and the
 * epoch check in the engine drops it if the run has moved on.
 */
export class PgBossQueue implements JobQueue {
  private constructor(private readonly boss: PgBoss) {}

  static async connect(
    connectionString: string,
    onError: (err: unknown) => void,
  ): Promise<PgBossQueue> {
    const boss = new PgBoss({ connectionString, schema: 'pgboss' });
    boss.on('error', onError);
    await boss.start();
    await boss.createQueue(QUEUE_NAMES.stage, {
      expireInSeconds: 6 * 60 * 60,
      retryLimit: 1,
      retryDelay: 30,
    });
    await boss.createQueue(QUEUE_NAMES.resume, { retryLimit: 3, retryDelay: 60 });
    return new PgBossQueue(boss);
  }

  async work<N extends QueueName>(
    name: N,
    concurrency: number,
    handler: (data: QueueData[N], signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    await this.boss.work<QueueData[N]>(
      QUEUE_NAMES[name],
      { batchSize: 1, localConcurrency: concurrency, pollingIntervalSeconds: 2 },
      async (jobs) => {
        for (const job of jobs) await handler(job.data, job.signal);
      },
    );
  }

  async send<N extends QueueName>(
    name: N,
    data: QueueData[N],
    options: SendOptions = {},
  ): Promise<void> {
    await this.boss.send(QUEUE_NAMES[name], data, {
      ...(options.startAfter && { startAfter: options.startAfter }),
      ...(options.singletonKey && { singletonKey: options.singletonKey }),
    });
  }

  async size(name: QueueName): Promise<number> {
    const q = await this.boss.getQueue(QUEUE_NAMES[name]);
    return q ? q.queuedCount + q.deferredCount : 0;
  }

  async stop(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 10_000 });
  }
}

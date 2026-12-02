import { PGlite } from '@electric-sql/pglite';
import type { FactoryEvent, WorkStage } from '@pixel-atelier/events';
import { getTableName, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import { AgentRoster } from '../agents/roster.js';
import { MIGRATIONS_DIR, type Db } from '../db/client.js';
import * as schema from '../db/schema.js';
import { Store } from '../db/store.js';
import { EventBus } from '../events/bus.js';
import {
  PipelineEngine,
  type LifecycleHook,
  type StageContext,
  type StageExecutor,
  type StageOutcome,
} from '../pipeline/engine.js';
import { InMemoryQueue } from '../scheduler/queue.js';
import { UsageState } from '../usage/usage.js';
import { Watchdog, type WatchdogOptions } from '../watchdog/watchdog.js';

let shared: Promise<Db> | null = null;

/**
 * An in-process Postgres (PGlite) with migrations applied. One instance per test file (starting
 * PGlite is slow and memory-hungry); tables are truncated for each caller.
 */
export async function createTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  shared ??= (async () => {
    const client = new PGlite();
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    return db;
  })();
  const db = await shared;
  const tables = Object.values(schema)
    .map((t) => `"${getTableName(t)}"`)
    .join(', ');
  await db.execute(sql.raw(`TRUNCATE ${tables} CASCADE`));
  return { db, close: () => Promise.resolve() };
}

type Script = (ctx: StageContext) => StageOutcome | Promise<StageOutcome>;

/** Executor whose outcome per stage is set by the test. Defaults to success. */
export class ScriptedExecutor implements StageExecutor {
  readonly calls: { runId: string; stage: WorkStage }[] = [];
  private scripts = new Map<WorkStage, Script[]>();

  /** Queue outcomes for a stage; the last one repeats. */
  on(stage: WorkStage, ...outcomes: (StageOutcome | Script)[]): this {
    this.scripts.set(
      stage,
      outcomes.map((o) => (typeof o === 'function' ? o : () => o)),
    );
    return this;
  }

  async execute(ctx: StageContext): Promise<StageOutcome> {
    this.calls.push({ runId: ctx.run.id, stage: ctx.stage });
    const list = this.scripts.get(ctx.stage);
    if (!list?.length) return { type: 'done' };
    const script = list.length > 1 ? list.shift() : list[0];
    return script ? script(ctx) : { type: 'done' };
  }
}

export async function createHarness(
  opts: {
    executor?: StageExecutor;
    concurrency?: number;
    watchdog?: Partial<WatchdogOptions>;
    hooks?: LifecycleHook[];
    now?: () => Date;
  } = {},
) {
  const { db, close } = await createTestDb();
  const store = new Store(db);
  const errors: unknown[] = [];
  const bus = new EventBus(store, (e) => errors.push(e));
  const events: FactoryEvent[] = [];
  bus.subscribe((e) => events.push(e));
  const queue = new InMemoryQueue((e) => errors.push(e));
  const roster = new AgentRoster(bus);
  const now = opts.now ?? (() => new Date());
  const usage = new UsageState(store, bus, roster, now);
  const watchdog = new Watchdog(store, {
    maxSameFailures: 5,
    noProgressMs: 30 * 60_000,
    now,
    ...opts.watchdog,
  });
  const executor = opts.executor ?? new ScriptedExecutor();
  const engine = new PipelineEngine({
    store,
    bus,
    queue,
    executor,
    usage,
    watchdog,
    concurrency: opts.concurrency ?? 1,
    hooks: opts.hooks ?? [],
    log: (level, msg, extra) => {
      if (level === 'error') errors.push(new Error(`${msg} ${JSON.stringify(extra ?? {})}`));
    },
    now,
  });
  await engine.start({ watchdogIntervalMs: 0 });

  /** Wait for queued work and persisted events to settle. */
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await queue.idle();
      await bus.flush();
    }
  };

  return {
    db,
    store,
    bus,
    queue,
    roster,
    usage,
    watchdog,
    engine,
    executor,
    events,
    errors,
    settle,
    close: async () => {
      await engine.shutdown();
      await close();
    },
  };
}

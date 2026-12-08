import { afterEach, describe, expect, it } from 'vitest';

import { ScriptedExecutor, createHarness } from '../testing/harness.js';

type Harness = Awaited<ReturnType<typeof createHarness>>;
let h: Harness | undefined;

afterEach(async () => {
  await h?.close();
  h = undefined;
});

const greenfield = { title: 'Todo app', kind: 'greenfield' as const, input: 'A simple todo list' };

async function approve(harness: Harness, runId: string, gate: 'spec' | 'design' | 'release') {
  await harness.engine.decideGate(runId, gate, { decision: 'approved' });
  await harness.settle();
}

describe('PipelineEngine happy path', () => {
  it('walks a run through every stage and gate to done', async () => {
    h = await createHarness();
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_spec');

    await approve(h, run.id, 'spec');
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_design');
    await approve(h, run.id, 'design');
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_release');
    await approve(h, run.id, 'release');
    expect((await h.store.getRun(run.id))?.stage).toBe('done');

    const executor = executorOf(h);
    expect(executor.calls.map((c) => c.stage)).toEqual([
      'spec',
      'design',
      'build',
      'review',
      'deploy',
    ]);

    const stages = h.events.flatMap((e) =>
      e.type === 'run.stage_changed' ? [`${e.data.from}>${e.data.to}`] : [],
    );
    expect(stages).toEqual([
      'queued>spec',
      'spec>gate_spec',
      'gate_spec>design',
      'design>gate_design',
      'gate_design>build',
      'build>review',
      'review>gate_release',
      'gate_release>deploy',
      'deploy>done',
    ]);

    const notes = await h.store.listNotifications();
    expect(notes.map((n) => n.kind).sort()).toEqual([
      'gate_ready',
      'gate_ready',
      'gate_ready',
      'run_done',
    ]);
    expect(h.errors).toEqual([]);
  });

  it('persists every event in order for SSE catch-up', async () => {
    h = await createHarness();
    await h.engine.createRun(greenfield);
    await h.settle();
    const stored = await h.store.eventsAfter(null);
    expect(stored.map((e) => (e as { id: string }).id)).toEqual(h.events.map((e) => e.id));
  });

  it('creates a project per greenfield run and reuses one for feature runs by repo', async () => {
    h = await createHarness();
    const a = await h.engine.createRun({
      title: 'Fix login',
      kind: 'feature',
      input: 'Login fails on Safari',
      repoUrl: 'git@github.com:me/shop.git',
    });
    const b = await h.engine.createRun({
      title: 'Add search',
      kind: 'feature',
      input: 'Search products',
      repoUrl: 'git@github.com:me/shop.git',
    });
    expect(a.projectId).toBe(b.projectId);
    expect((await h.store.getProject(a.projectId))?.name).toBe('shop');
  });
});

describe('gates', () => {
  it('sends a rejected spec back to the PM with the comment stored', async () => {
    h = await createHarness();
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    await h.engine.decideGate(run.id, 'spec', {
      decision: 'rejected',
      comment: 'Add due dates',
    });
    await h.settle();
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_spec');
    expect((await h.store.lastRejection(run.id, 'spec'))?.comment).toBe('Add due dates');
    const calls = executorOf(h).calls.map((c) => c.stage);
    expect(calls).toEqual(['spec', 'spec']);
  });

  it('refuses a decision for a gate the run is not at', async () => {
    h = await createHarness();
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    await expect(h.engine.decideGate(run.id, 'release', { decision: 'approved' })).rejects.toThrow(
      /not waiting at the release gate/,
    );
  });

  it('sends a rejected release back to build', async () => {
    h = await createHarness();
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    await approve(h, run.id, 'spec');
    await approve(h, run.id, 'design');
    await h.engine.decideGate(run.id, 'release', {
      decision: 'rejected',
      comment: 'Button is ugly',
    });
    await h.settle();
    const calls = executorOf(h).calls.map((c) => c.stage);
    expect(calls.slice(-2)).toEqual(['build', 'review']);
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_release');
  });
});

describe('review and deploy loops', () => {
  it('loops review findings back to build', async () => {
    const executor = new ScriptedExecutor().on(
      'review',
      { type: 'rework', reason: 'XSS in comments' },
      { type: 'done' },
    );
    h = await createHarness({ executor });
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    await approve(h, run.id, 'spec');
    await approve(h, run.id, 'design');
    expect(executor.calls.map((c) => c.stage).slice(2)).toEqual([
      'build',
      'review',
      'build',
      'review',
    ]);
    const rework = h.events.find(
      (e) => e.type === 'run.stage_changed' && e.data.to === 'build' && e.data.from === 'review',
    );
    expect(rework?.type === 'run.stage_changed' && rework.data.reason).toBe('XSS in comments');
  });
});

describe('watchdog (FR-018)', () => {
  it('retries a failing stage and pauses after the same failure 5 times', async () => {
    const executor = new ScriptedExecutor().on('spec', {
      type: 'retry',
      reason: 'npm ERR! missing script: test (took 1203ms)',
    });
    h = await createHarness({ executor });
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    const after = await h.store.getRun(run.id);
    expect(executor.calls).toHaveLength(5);
    expect(after?.stage).toBe('paused');
    expect(after?.resumeStage).toBe('spec');
    expect(after?.pausedReason).toMatch(/^Same failure 5 times in a row/);
    expect((await h.store.listNotifications()).some((n) => n.kind === 'run_paused')).toBe(true);
  });

  it('resets the count when the failure changes', async () => {
    let n = 0;
    const executor = new ScriptedExecutor().on('spec', () =>
      ++n < 8 ? { type: 'retry', reason: n % 2 ? 'error A' : 'error B' } : { type: 'done' },
    );
    h = await createHarness({ executor });
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_spec');
  });

  it('pauses a run with no progress for 30 minutes, aborting the agent', async () => {
    // Relative to the real time: the run's start is stamped with the real clock.
    const t0 = Date.now();
    let clock = new Date(t0);
    let aborted = false;
    let release: () => void = () => undefined;
    const executor = new ScriptedExecutor().on('spec', ({ signal }) => {
      return new Promise((resolve) => {
        release = () => {
          resolve({ type: 'done' });
        };
        signal.addEventListener('abort', () => {
          aborted = true;
          resolve({ type: 'retry', reason: 'aborted' });
        });
      });
    });
    h = await createHarness({ executor, now: () => clock });
    const run = await h.engine.createRun(greenfield);
    await new Promise((r) => setTimeout(r, 20));
    expect(h.engine.activeRunIds()).toEqual([run.id]);

    clock = new Date(t0 + 29 * 60_000);
    await h.engine.checkStalled();
    expect(aborted).toBe(false);

    clock = new Date(t0 + 31 * 60_000);
    await h.engine.checkStalled();
    await h.settle();
    expect(aborted).toBe(true);
    const after = await h.store.getRun(run.id);
    expect(after?.stage).toBe('paused');
    expect(after?.pausedReason).toBe('No progress for 30 minutes');
    release();
  });

  it('resumes a paused run where it stopped', async () => {
    let fail = true;
    const executor = new ScriptedExecutor().on('spec', () =>
      fail ? { type: 'pause', reason: 'bad token' } : { type: 'done' },
    );
    h = await createHarness({ executor });
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    expect((await h.store.getRun(run.id))?.stage).toBe('paused');
    fail = false;
    await h.engine.resume(run.id);
    await h.settle();
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_spec');
  });
});

describe('usage limits', () => {
  it('pauses on a usage limit, sends everyone on break and auto-resumes at reset', async () => {
    // The reset time is set when the limit is hit, not when the test starts: a slow harness
    // start-up would otherwise put it in the past, and the run would resume straight into the
    // limit again until the test timed out.
    const WINDOW_MS = 500;
    let limited = true;
    let resetsAt = new Date(0);
    const executor = new ScriptedExecutor().on('spec', () => {
      if (!limited) return { type: 'done' };
      resetsAt = new Date(Date.now() + WINDOW_MS);
      return { type: 'usage_limit', resetsAt };
    });
    h = await createHarness({ executor });
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    const paused = await h.store.getRun(run.id);
    expect(paused?.stage).toBe('paused');
    expect(paused?.pausedReason).toMatch(/^Usage limit reached/);
    expect(h.usage.activeLimit()?.getTime()).toBe(resetsAt.getTime());
    expect(h.roster.list().every((a) => a.status === 'on_break')).toBe(true);
    expect(h.events.some((e) => e.type === 'usage.limit_hit')).toBe(true);

    limited = false;
    await new Promise((r) => setTimeout(r, Math.max(0, resetsAt.getTime() - Date.now()) + 100));
    await h.settle();
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_spec');
    expect(h.events.some((e) => e.type === 'usage.resumed')).toBe(true);
    expect(h.roster.list().some((a) => a.status === 'on_break')).toBe(false);
  });

  it('does not start new work while the limit is in force', async () => {
    h = await createHarness();
    await h.usage.limitHit(new Date(Date.now() + 60_000));
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    expect(executorOf(h).calls).toHaveLength(0);
    expect((await h.store.getRun(run.id))?.stage).toBe('paused');
  });
});

describe('owner controls', () => {
  it('stops a running stage and marks the run failed', async () => {
    let aborted = false;
    const executor = new ScriptedExecutor().on(
      'spec',
      ({ signal }) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => {
            aborted = true;
            resolve({ type: 'done' });
          });
        }),
    );
    h = await createHarness({ executor });
    const run = await h.engine.createRun(greenfield);
    await new Promise((r) => setTimeout(r, 20));
    await h.engine.stop(run.id);
    await h.settle();
    expect(aborted).toBe(true);
    expect((await h.store.getRun(run.id))?.stage).toBe('failed');
    expect((await h.store.listNotifications()).some((n) => n.kind === 'run_failed')).toBe(true);
  });

  it('cannot pause a run waiting at a gate', async () => {
    h = await createHarness();
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    await expect(h.engine.pause(run.id)).rejects.toThrow(/cannot pause/);
  });

  it('runs one agent at a time with concurrency 1 (NFR-009)', async () => {
    let active = 0;
    let maxActive = 0;
    const slow = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return { type: 'done' as const };
    };
    const executor = new ScriptedExecutor().on('spec', slow);
    h = await createHarness({ executor });
    await Promise.all([
      h.engine.createRun(greenfield),
      h.engine.createRun({ ...greenfield, title: 'Blog' }),
      h.engine.createRun({ ...greenfield, title: 'Shop' }),
    ]);
    await h.settle();
    expect(executor.calls).toHaveLength(3);
    expect(maxActive).toBe(1);
  });
});

describe('restart recovery', () => {
  it('drops stale jobs and reschedules runs that were mid-stage', async () => {
    h = await createHarness();
    const run = await h.engine.createRun(greenfield);
    await h.settle();
    await approve(h, run.id, 'spec');
    // Simulate a crash mid-design: put the run back in design with an old epoch.
    await h.store.updateRun(run.id, {
      stage: 'design',
      snapshot: {
        value: 'design',
        context: { resumeTo: 'spec', pausedReason: null, lastRework: null },
      },
    });
    const before = (await h.store.getRun(run.id))?.jobEpoch ?? 0;
    // A stale job from the old process is ignored.
    await h.engine.runStageJob(
      { runId: run.id, stage: 'design', epoch: before - 1 },
      new AbortController().signal,
    );
    expect((await h.store.getRun(run.id))?.stage).toBe('design');

    await h.engine.shutdown();
    const h2 = await createHarnessOnStore(h);
    await h2.settle();
    expect((await h.store.getRun(run.id))?.stage).toBe('gate_design');
    await h2.engine.shutdown();
  });
});

/** A second engine on the same database, as after a restart. */
async function createHarnessOnStore(prev: Harness) {
  const { PipelineEngine } = await import('./engine.js');
  const { InMemoryQueue } = await import('../scheduler/queue.js');
  const queue = new InMemoryQueue();
  const engine = new PipelineEngine({
    store: prev.store,
    bus: prev.bus,
    queue,
    executor: new ScriptedExecutor(),
    usage: prev.usage,
    watchdog: prev.watchdog,
    concurrency: 1,
    log: () => undefined,
  });
  await engine.start({ watchdogIntervalMs: 0 });
  return {
    engine,
    settle: async () => {
      for (let i = 0; i < 3; i++) {
        await queue.idle();
        await prev.bus.flush();
      }
    },
  };
}

function executorOf(harness: Harness): ScriptedExecutor {
  if (!(harness.executor instanceof ScriptedExecutor)) throw new Error('not scripted');
  return harness.executor;
}

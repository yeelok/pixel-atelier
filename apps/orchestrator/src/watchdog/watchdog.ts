import { createHash } from 'node:crypto';

import type { Store } from '../db/store.js';

export type WatchdogOptions = {
  /** Pause after the same failure this many times in a row (FR-018). */
  maxSameFailures: number;
  /** Pause when a working run shows no progress for this long (FR-018). */
  noProgressMs: number;
  now: () => Date;
};

export const DEFAULT_WATCHDOG: WatchdogOptions = {
  maxSameFailures: 5,
  noProgressMs: 30 * 60 * 1000,
  now: () => new Date(),
};

type FailureState = { signature: string; count: number; sample: string };

// eslint-disable-next-line no-control-regex -- matching terminal colour codes is the point
const ANSI_ESCAPE = /\x1b\[[0-9;]*m/g;

/**
 * Normalize a failure message so repeats of the same problem match even when timings,
 * line numbers, ids or temp paths differ.
 */
export function failureSignature(message: string): string {
  const normalized = message
    .toLowerCase()
    .replace(ANSI_ESCAPE, '')
    .replace(/[0-9a-f]{7,}/g, '#')
    .replace(/\d+(\.\d+)?\s*(ms|s|m)\b/g, 'T')
    .replace(/\d+/g, 'N')
    .replace(/\/(tmp|var|private)\/\S+/g, 'PATH')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

/** Stuck-run backstop (FR-018): repeated identical failures and no-progress timeouts. */
export class Watchdog {
  constructor(
    private readonly store: Store,
    private readonly options: WatchdogOptions = DEFAULT_WATCHDOG,
  ) {}

  /** Record a failed attempt. Returns whether the run should now be paused. */
  async recordFailure(
    runId: string,
    message: string,
  ): Promise<{ count: number; shouldPause: boolean }> {
    const signature = failureSignature(message);
    const key = `failures:${runId}`;
    const prev = await this.store.getKv<FailureState | null>(key);
    const count = prev?.signature === signature ? prev.count + 1 : 1;
    await this.store.setKv(key, { signature, count, sample: message.slice(0, 2000) });
    return { count, shouldPause: count >= this.options.maxSameFailures };
  }

  async clearFailures(runId: string): Promise<void> {
    await this.store.setKv(`failures:${runId}`, null);
  }

  /** Mark progress: a new commit, changed test results, or the agent changing files. */
  async progress(runId: string): Promise<void> {
    await this.store.updateRun(runId, { lastProgressAt: this.options.now() });
  }

  /**
   * Which of the currently executing runs have stalled. `startedAt` is when each job began,
   * so a job is never judged on progress from before it started.
   */
  async stalled(active: Map<string, { startedAt: Date }>): Promise<string[]> {
    const out: string[] = [];
    const now = this.options.now().getTime();
    for (const [runId, job] of active) {
      const run = await this.store.getRun(runId);
      if (!run) continue;
      const last = Math.max(run.lastProgressAt.getTime(), job.startedAt.getTime());
      if (now - last > this.options.noProgressMs) out.push(runId);
    }
    return out;
  }

  get noProgressMs(): number {
    return this.options.noProgressMs;
  }

  get maxSameFailures(): number {
    return this.options.maxSameFailures;
  }
}

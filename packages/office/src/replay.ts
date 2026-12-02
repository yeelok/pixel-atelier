import type { FactoryEvent } from '@pixel-atelier/events';

/**
 * Time-lapse replay of a finished run (office-view.md §4): plays recorded events back faster
 * than real time, with long gaps (e.g. waiting at a gate overnight) squeezed.
 */
export type ReplayStep = { delayMs: number; event: FactoryEvent };

export function replaySchedule(
  events: FactoryEvent[],
  opts: { speed?: number; maxGapMs?: number } = {},
): ReplayStep[] {
  const speed = opts.speed ?? 10;
  const maxGap = opts.maxGapMs ?? 1500;
  const steps: ReplayStep[] = [];
  let prev: number | null = null;
  for (const event of [...events].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const t = Date.parse(event.ts);
    const gap = prev === null ? 0 : Math.max(0, t - prev) / speed;
    steps.push({ delayMs: Math.min(gap, maxGap), event });
    prev = t;
  }
  return steps;
}

/** Play steps through `apply`; returns a cancel function. */
export function playReplay(
  steps: ReplayStep[],
  apply: (e: FactoryEvent) => void,
  onEnd?: () => void,
): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let i = 0;
  const next = () => {
    if (cancelled) return;
    const step = steps[i];
    if (!step) {
      onEnd?.();
      return;
    }
    timer = setTimeout(() => {
      if (cancelled) return;
      apply(step.event);
      i++;
      next();
    }, step.delayMs);
  };
  next();
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
  };
}

import type { ArtifactDto, FactoryEvent, RunDetailDto, Stage } from '@pixel-atelier/events';

import { PIPELINE, isGate } from './stages';

export type ArtifactSummary = Omit<ArtifactDto, 'content'>;

/** How a step of the run went. */
export type StepState =
  | 'working'
  | 'done'
  | 'sent_back'
  | 'waiting'
  | 'approved'
  | 'rejected'
  | 'paused'
  | 'failed'
  | 'stopped';

/** One stage the run went through: a piece of work or a gate. */
export type StoryStep = {
  key: string;
  stage: Stage;
  startedAt: string;
  endedAt: string | null;
  state: StepState;
  /** Why it was sent back, paused or failed; the owner's comment at a gate. */
  note: string | null;
  /** Agents that worked on it, in order of first appearance. */
  agents: string[];
  artifacts: ArtifactSummary[];
  /** The run's events during the step. */
  events: FactoryEvent[];
  /** A few words on the result, e.g. "12 tests passed" or "Spec, Task plan". */
  summary: string | null;
};

/** The pipeline from where it (re)started: round 1 is the first pass, each rework starts another. */
export type StoryRound = {
  n: number;
  /** Why the run went back, for rounds after the first. */
  cause: string | null;
  steps: StoryStep[];
};

const WORK: ReadonlySet<Stage> = new Set([
  'spec',
  'questions',
  'gate_spec',
  'design',
  'gate_design',
  'build',
  'review',
  'gate_release',
  'deploy',
]);

const order = (s: Stage) => PIPELINE.indexOf(s);

/**
 * The run as a story: rounds of steps, oldest first, built from its stage changes, gate decisions,
 * artifacts and agent events. A step going back to an earlier stage (a gate sent back, review or
 * a failed deploy asking for rework) starts a new round.
 */
export function buildStory(
  run: Pick<RunDetailDto, 'artifacts'>,
  events: FactoryEvent[],
): StoryRound[] {
  const rounds: StoryRound[] = [];
  // The step in progress; a holder so closures and the loop agree on its type.
  const cur: { step: StoryStep | null } = { step: null };
  const sorted = [...events].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const begin = (stage: Stage, at: string, key: string, cause: string | null) => {
    const prev = cur.step;
    if (prev === null || order(stage) <= order(prev.stage)) {
      rounds.push({ n: rounds.length + 1, cause: prev === null ? null : cause, steps: [] });
    }
    const step: StoryStep = {
      key,
      stage,
      startedAt: at,
      endedAt: null,
      state: isGate(stage) ? 'waiting' : 'working',
      note: null,
      agents: [],
      artifacts: [],
      events: [],
      summary: null,
    };
    rounds.at(-1)?.steps.push(step);
    cur.step = step;
  };

  for (const e of sorted) {
    const step = cur.step;
    if (e.type === 'run.stage_changed') {
      const { from, to, reason } = e.data;
      if (to === 'queued') continue;
      if (to === 'paused') {
        if (step) {
          step.state = 'paused';
          step.note = reason ?? null;
        }
        continue;
      }
      if (to === 'failed') {
        if (step) {
          step.state = from === 'paused' ? 'stopped' : 'failed';
          step.note = reason ?? step.note;
          step.endedAt = e.ts;
        }
        continue;
      }
      if (step && (to === 'done' || WORK.has(to))) {
        // Back from a pause to the same stage: the same step carries on.
        if (step.stage === to && step.state === 'paused') {
          step.state = isGate(to) ? 'waiting' : 'working';
          step.note = null;
          continue;
        }
        step.endedAt ??= e.ts;
        if (step.state === 'working' || step.state === 'paused') step.state = 'done';
      }
      if (!WORK.has(to)) continue;
      let cause: string | null = null;
      if (step && order(to) <= order(step.stage)) {
        if (step.state === 'rejected') {
          cause = step.note ? `You sent it back: ${step.note}` : 'You sent it back';
        } else {
          step.state = 'sent_back';
          step.note = reason ?? null;
          cause = reason ?? null;
        }
      }
      begin(to, e.ts, e.id, cause);
      continue;
    }
    if (!step) continue;
    if (e.type === 'gate.decided' && isGate(step.stage)) {
      step.state = e.data.decision;
      step.note = e.data.comment ?? null;
      step.endedAt = e.ts;
    }
    step.events.push(e);
    if (
      e.type === 'agent.status_changed' &&
      e.agentId &&
      (e.data.status === 'working' || e.data.status === 'thinking') &&
      !step.agents.includes(e.agentId)
    ) {
      step.agents.push(e.agentId);
    }
  }

  // Each document goes to the latest step of its stage that had started when it was written.
  const all = rounds.flatMap((r) => r.steps).reverse();
  for (const a of run.artifacts) {
    const owner =
      all.find((s) => s.stage === a.stage && s.startedAt <= a.createdAt) ??
      all.find((s) => !isGate(s.stage) && s.startedAt <= a.createdAt);
    owner?.artifacts.push(a);
  }
  for (const s of all) s.summary = summarize(s);
  return rounds;
}

function summarize(s: StoryStep): string | null {
  const tests = [...s.events].reverse().find((e) => e.type === 'tests.result');
  if (tests?.type === 'tests.result') {
    const { passed, failed } = tests.data;
    return failed
      ? `${String(failed)} of ${String(passed + failed)} tests failed`
      : `${String(passed)} tests passed`;
  }
  if (s.events.some((e) => e.type === 'deploy.succeeded')) return 'Deployed';
  const docs = s.artifacts.filter((a) => a.kind !== 'log').map((a) => a.title);
  if (docs.length) return docs.slice(0, 3).join(', ') + (docs.length > 3 ? '…' : '');
  return null;
}

/** The role an agent id belongs to: "temp-engineer-1" → "engineer". */
export function roleOfAgent(id: string): string {
  return /^(?:temp-)?([a-z]+)/.exec(id)?.[1] ?? id;
}

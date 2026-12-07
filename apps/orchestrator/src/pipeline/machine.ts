import type { Gate, Stage, WorkStage } from '@pixel-atelier/events';
import { assign, setup } from 'xstate';

/**
 * The run lifecycle (architecture overview §4) as an XState v5 machine.
 * The machine is pure: the PipelineEngine watches state changes and performs side effects
 * (scheduling stage jobs, opening gates, notifications).
 */

export type RunMachineContext = {
  /** Stage to continue when a paused run resumes. */
  resumeTo: WorkStage;
  pausedReason: string | null;
  /** Why the run was last sent back to an earlier stage. */
  lastRework: string | null;
};

export type RunMachineEvent =
  /** Leave the queue and start (or continue) work. */
  | { type: 'START' }
  /** The current work stage finished successfully. */
  | { type: 'STAGE_DONE' }
  /** The PM needs the owner's answers before writing the spec (FR-033). */
  | { type: 'ASK' }
  /** The owner answered the PM's questions. */
  | { type: 'ANSWER' }
  /** Review or deploy found problems: back to build. */
  | { type: 'REWORK'; reason: string }
  | { type: 'APPROVE' }
  | { type: 'REJECT'; comment?: string }
  | { type: 'PAUSE'; reason: string }
  | { type: 'RESUME' }
  /** The owner abandons the run. */
  | { type: 'STOP' };

const pauseFrom = (stage: WorkStage) => ({
  target: 'paused' as const,
  actions: { type: 'recordPause' as const, params: { stage } },
});

const rework = { target: 'build' as const, actions: 'recordRework' as const };

export const runMachine = setup({
  types: {
    context: {} as RunMachineContext,
    events: {} as RunMachineEvent,
  },
  guards: {
    resumeTo: ({ context }, params: { stage: WorkStage }) => context.resumeTo === params.stage,
  },
  actions: {
    recordPause: assign(({ event }, params: { stage: WorkStage }) => ({
      resumeTo: params.stage,
      pausedReason: event.type === 'PAUSE' ? event.reason : null,
    })),
    recordRework: assign(({ event }) => ({
      lastRework: event.type === 'REWORK' ? event.reason : 'release gate rejected',
    })),
    clearPause: assign({ pausedReason: () => null }),
  },
}).createMachine({
  id: 'run',
  initial: 'queued',
  context: { resumeTo: 'spec', pausedReason: null, lastRework: null },
  states: {
    queued: {
      on: {
        START: [
          { guard: { type: 'resumeTo', params: { stage: 'design' } }, target: 'design' },
          { guard: { type: 'resumeTo', params: { stage: 'build' } }, target: 'build' },
          { guard: { type: 'resumeTo', params: { stage: 'review' } }, target: 'review' },
          { guard: { type: 'resumeTo', params: { stage: 'deploy' } }, target: 'deploy' },
          { target: 'spec' },
        ],
        STOP: 'failed',
      },
    },
    spec: { on: { STAGE_DONE: 'gate_spec', ASK: 'questions', PAUSE: pauseFrom('spec') } },
    questions: { on: { ANSWER: 'spec', STOP: 'failed' } },
    gate_spec: {
      on: { APPROVE: 'design', REJECT: 'spec', STOP: 'failed' },
    },
    design: { on: { STAGE_DONE: 'gate_design', PAUSE: pauseFrom('design') } },
    gate_design: {
      on: { APPROVE: 'build', REJECT: 'design', STOP: 'failed' },
    },
    build: { on: { STAGE_DONE: 'review', PAUSE: pauseFrom('build') } },
    review: {
      on: { STAGE_DONE: 'gate_release', REWORK: rework, PAUSE: pauseFrom('review') },
    },
    gate_release: {
      on: {
        APPROVE: 'deploy',
        REJECT: { target: 'build', actions: 'recordRework' },
        STOP: 'failed',
      },
    },
    deploy: { on: { STAGE_DONE: 'done', REWORK: rework, PAUSE: pauseFrom('deploy') } },
    paused: {
      on: {
        RESUME: { target: 'queued', actions: 'clearPause' },
        STOP: 'failed',
      },
    },
    done: { type: 'final' },
    failed: { type: 'final' },
  },
});

export const WORK_STAGES: readonly WorkStage[] = ['spec', 'design', 'build', 'review', 'deploy'];

export function isWorkStage(stage: Stage): stage is WorkStage {
  return (WORK_STAGES as readonly string[]).includes(stage);
}

export const GATE_OF_STAGE: Partial<Record<Stage, Gate>> = {
  gate_spec: 'spec',
  gate_design: 'design',
  gate_release: 'release',
};

export const STAGE_OF_GATE: Record<Gate, Stage> = {
  spec: 'gate_spec',
  design: 'gate_design',
  release: 'gate_release',
};

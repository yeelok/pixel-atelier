import { z } from 'zod';

import { AgentRole, AgentStatus, AgentId, Gate, Stage, Ulid } from './primitives.js';

/** Fields every event carries (architecture overview §5). */
const envelope = {
  id: Ulid,
  ts: z.iso.datetime(),
  runId: Ulid.optional(),
  projectId: Ulid.optional(),
  agentId: AgentId.optional(),
};

const event = <T extends string, D extends z.ZodType>(type: T, data: D) =>
  z.object({ ...envelope, type: z.literal(type), data });

export const RunCreated = event(
  'run.created',
  z.object({
    title: z.string().min(1),
    kind: z.enum(['greenfield', 'feature']),
    repoUrl: z.string().min(1).optional(),
  }),
);

export const RunStageChanged = event('run.stage_changed', z.object({ from: Stage, to: Stage }));

export const AgentStatusChanged = event(
  'agent.status_changed',
  z.object({ status: AgentStatus, reason: z.string().optional() }),
);

export const AgentToolUsed = event(
  'agent.tool_used',
  z.object({
    tool: z.string().min(1),
    /** Short human-readable summary for the speech bubble, e.g. "Editing page.tsx". */
    summary: z.string().min(1).max(120),
  }),
);

export const AgentOutput = event('agent.output', z.object({ chunk: z.string() }));

export const TestsResult = event(
  'tests.result',
  z.object({
    passed: z.int().nonnegative(),
    failed: z.int().nonnegative(),
    skipped: z.int().nonnegative(),
    durationMs: z.int().nonnegative(),
  }),
);

export const CiResult = event('ci.result', z.object({ status: z.enum(['passed', 'failed']) }));

export const GateOpened = event('gate.opened', z.object({ gate: Gate }));

export const GateDecided = event(
  'gate.decided',
  z.object({
    gate: Gate,
    decision: z.enum(['approved', 'rejected']),
    comment: z.string().optional(),
  }),
);

export const UsageLimitHit = event('usage.limit_hit', z.object({ resetsAt: z.iso.datetime() }));

export const UsageResumed = event('usage.resumed', z.object({}));

export const UsageSnapshot = event(
  'usage.snapshot',
  z.object({
    usedPercent: z.number().min(0).max(100),
    windowResetsAt: z.iso.datetime().optional(),
    queueLength: z.int().nonnegative(),
  }),
);

export const AgentHired = event('agent.hired', z.object({ role: AgentRole }));

export const AgentReleased = event('agent.released', z.object({ role: AgentRole }));

export const DeploySucceeded = event(
  'deploy.succeeded',
  z.object({ url: z.url(), port: z.int().min(1).max(65535) }),
);

/** Every event PixelAtelier can emit, discriminated by `type`. */
export const FactoryEvent = z.discriminatedUnion('type', [
  RunCreated,
  RunStageChanged,
  AgentStatusChanged,
  AgentToolUsed,
  AgentOutput,
  TestsResult,
  CiResult,
  GateOpened,
  GateDecided,
  UsageLimitHit,
  UsageResumed,
  UsageSnapshot,
  AgentHired,
  AgentReleased,
  DeploySucceeded,
]);

export type FactoryEvent = z.infer<typeof FactoryEvent>;
export type EventType = FactoryEvent['type'];
export type EventOf<T extends EventType> = Extract<FactoryEvent, { type: T }>;
export type EventData<T extends EventType> = EventOf<T>['data'];

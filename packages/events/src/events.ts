import { z } from 'zod';

import {
  AgentRole,
  AgentStatus,
  AgentId,
  ArtifactKind,
  Gate,
  NotificationKind,
  RunKind,
  Stage,
  Ulid,
} from './primitives.js';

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

export const ProjectCreated = event(
  'project.created',
  z.object({ name: z.string().min(1), repoUrl: z.string().min(1).optional() }),
);

export const ProjectDeleted = event('project.deleted', z.object({ name: z.string().min(1) }));

export const RunCreated = event(
  'run.created',
  z.object({
    title: z.string().min(1),
    kind: RunKind,
    repoUrl: z.string().min(1).optional(),
  }),
);

export const RunStageChanged = event(
  'run.stage_changed',
  z.object({ from: Stage, to: Stage, reason: z.string().optional() }),
);

/** Time and usage a run has spent so far (FR-015). Totals, not deltas. */
export const RunUsageUpdated = event(
  'run.usage_updated',
  z.object({
    costUsd: z.number().nonnegative(),
    durationMs: z.int().nonnegative(),
    turns: z.int().nonnegative(),
    inputTokens: z.int().nonnegative(),
    outputTokens: z.int().nonnegative(),
  }),
);

export const ArtifactCreated = event(
  'artifact.created',
  z.object({ artifactId: Ulid, kind: ArtifactKind, title: z.string().min(1) }),
);

export const NotificationCreated = event(
  'notification.created',
  z.object({ notificationId: Ulid, kind: NotificationKind, title: z.string().min(1) }),
);

export const PreviewReady = event(
  'preview.ready',
  z.object({ url: z.url(), port: z.int().min(1).max(65535) }),
);

export const AgentStatusChanged = event(
  'agent.status_changed',
  z.object({
    status: AgentStatus,
    reason: z.string().optional(),
    /** What the agent is working on, e.g. "Writing the spec". */
    task: z.string().optional(),
  }),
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

/** The PM asked the owner a round of questions (FR-033). */
export const QuestionsAsked = event(
  'questions.asked',
  z.object({ round: z.int().positive(), count: z.int().positive() }),
);

export const QuestionsAnswered = event(
  'questions.answered',
  z.object({ round: z.int().positive() }),
);

export const GateDecided = event(
  'gate.decided',
  z.object({
    gate: Gate,
    decision: z.enum(['approved', 'rejected']),
    comment: z.string().optional(),
    /** Decided by the factory: the gate's check found nothing that needs the owner. */
    auto: z.boolean().optional(),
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
  ProjectCreated,
  ProjectDeleted,
  RunCreated,
  RunStageChanged,
  RunUsageUpdated,
  ArtifactCreated,
  NotificationCreated,
  PreviewReady,
  AgentStatusChanged,
  AgentToolUsed,
  AgentOutput,
  TestsResult,
  CiResult,
  GateOpened,
  GateDecided,
  QuestionsAsked,
  QuestionsAnswered,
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

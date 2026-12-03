import { z } from 'zod';

import {
  AgentId,
  AgentRole,
  AgentStatus,
  ArtifactKind,
  Gate,
  NotificationKind,
  RunKind,
  Stage,
  Ulid,
} from './primitives.js';

/**
 * REST contracts between the dashboard and the orchestrator.
 * Requests are validated by the orchestrator; responses are validated by the dashboard client.
 */

// ---------- Projects ----------

export const ProjectDto = z.object({
  id: Ulid,
  name: z.string(),
  slug: z.string(),
  /** Hex colour for this project's folders in the office (FR-021). */
  color: z.string(),
  repoUrl: z.string().nullable(),
  gitProvider: z.string(),
  /** The factory has its code: a repository, or a local copy from an earlier run. */
  hasCode: z.boolean().default(false),
  createdAt: z.iso.datetime(),
});
export type ProjectDto = z.infer<typeof ProjectDto>;

/** A git URL the factory can clone over SSH or HTTPS. */
const RepoUrl = z
  .string()
  .trim()
  .regex(/^(git@[^:\s]+:\S+|ssh:\/\/\S+|https:\/\/\S+)$/, 'not a git URL');

/** Add a project by name, with an existing repository or none (one is made on its first run). */
export const CreateProjectRequest = z.object({
  name: z.string().trim().min(1).max(100),
  repoUrl: RepoUrl.optional(),
});
export type CreateProjectRequest = z.infer<typeof CreateProjectRequest>;

// ---------- Runs ----------

export const CreateRunRequest = z
  .object({
    title: z.string().trim().min(1).max(200),
    kind: RunKind,
    /** The idea (greenfield) or the ticket text (feature). */
    input: z.string().trim().min(1).max(50_000),
    /** Existing repo for a feature run, e.g. git@github.com:me/app.git. */
    repoUrl: z.string().trim().min(1).optional(),
    /** Reuse an existing project (feature runs on a factory-built app). */
    projectId: Ulid.optional(),
  })
  .refine((r) => r.kind === 'greenfield' || r.repoUrl !== undefined || r.projectId !== undefined, {
    message: 'feature runs need a repoUrl or projectId',
    path: ['repoUrl'],
  });
export type CreateRunRequest = z.infer<typeof CreateRunRequest>;

export const RunUsage = z.object({
  costUsd: z.number(),
  durationMs: z.int(),
  turns: z.int(),
  inputTokens: z.int(),
  outputTokens: z.int(),
});
export type RunUsage = z.infer<typeof RunUsage>;

export const RunDto = z.object({
  id: Ulid,
  projectId: Ulid,
  title: z.string(),
  kind: RunKind,
  input: z.string(),
  stage: Stage,
  /** Stage to go back to on resume, when paused. */
  resumeStage: Stage.nullable(),
  pausedReason: z.string().nullable(),
  branch: z.string().nullable(),
  previewUrl: z.string().nullable(),
  /** The run's pull request, once one is open (GitHub projects). */
  prUrl: z.string().nullable().default(null),
  usage: RunUsage,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type RunDto = z.infer<typeof RunDto>;

export const ArtifactDto = z.object({
  id: Ulid,
  runId: Ulid,
  kind: ArtifactKind,
  title: z.string(),
  stage: Stage,
  /** Markdown, unified diff, or JSON text depending on kind. */
  content: z.string(),
  createdAt: z.iso.datetime(),
});
export type ArtifactDto = z.infer<typeof ArtifactDto>;

export const InlineComment = z.object({
  /** Artifact the comment is on. */
  artifactId: Ulid,
  /** 1-based line in the artifact content. */
  line: z.int().positive(),
  text: z.string().trim().min(1).max(5_000),
});
export type InlineComment = z.infer<typeof InlineComment>;

export const GateDto = z.object({
  id: Ulid,
  runId: Ulid,
  gate: Gate,
  status: z.enum(['open', 'approved', 'rejected']),
  comment: z.string().nullable(),
  comments: z.array(InlineComment),
  openedAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});
export type GateDto = z.infer<typeof GateDto>;

export const GateDecisionRequest = z.object({
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().trim().max(10_000).optional(),
  comments: z.array(InlineComment).max(200).default([]),
});
export type GateDecisionRequest = z.input<typeof GateDecisionRequest>;

export const TestSummary = z.object({
  passed: z.int(),
  failed: z.int(),
  skipped: z.int(),
  durationMs: z.int(),
  /** Line coverage percent, when the project reports it. */
  coveragePercent: z.number().nullable(),
});
export type TestSummary = z.infer<typeof TestSummary>;

export const RunDetailDto = RunDto.extend({
  project: ProjectDto,
  gates: z.array(GateDto),
  artifacts: z.array(ArtifactDto.omit({ content: true })),
  tests: TestSummary.nullable(),
});
export type RunDetailDto = z.infer<typeof RunDetailDto>;

// ---------- Notifications (FR-019) ----------

export const NotificationDto = z.object({
  id: Ulid,
  runId: Ulid.nullable(),
  kind: NotificationKind,
  title: z.string(),
  read: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type NotificationDto = z.infer<typeof NotificationDto>;

// ---------- Office roster & usage ----------

export const AgentDto = z.object({
  id: AgentId,
  role: AgentRole,
  status: AgentStatus,
  runId: Ulid.nullable(),
  task: z.string().nullable(),
  temp: z.boolean(),
});
export type AgentDto = z.infer<typeof AgentDto>;

export const UsageDto = z.object({
  runtime: z.enum(['cli-subscription', 'api-key', 'fake']),
  concurrency: z.int().positive(),
  activeRuns: z.int().nonnegative(),
  queueLength: z.int().nonnegative(),
  limitHit: z.boolean(),
  resetsAt: z.iso.datetime().nullable(),
  /** Spend across all runs, as reported by the CLI. */
  totalCostUsd: z.number(),
});
export type UsageDto = z.infer<typeof UsageDto>;

export const DeploymentDto = z.object({
  id: Ulid,
  projectId: Ulid,
  runId: Ulid,
  url: z.string(),
  port: z.int(),
  status: z.enum(['running', 'stopped', 'failed']),
  createdAt: z.iso.datetime(),
});
export type DeploymentDto = z.infer<typeof DeploymentDto>;

export const ApiError = z.object({ error: z.string(), details: z.unknown().optional() });
export type ApiError = z.infer<typeof ApiError>;

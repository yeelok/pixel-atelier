import { z } from 'zod';

import { QuestionRound } from './questions.js';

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
  /** Set when the owner cleared the finished run from the Runs list. */
  clearedAt: z.iso.datetime().nullable().default(null),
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

/** Whether a gate needs the owner, as judged when its stage finished. */
export const GateCheck = z.object({
  askOwner: z.boolean(),
  reasons: z.array(z.string()).default([]),
});
export type GateCheck = z.infer<typeof GateCheck>;

export const RunDetailDto = RunDto.extend({
  project: ProjectDto,
  gates: z.array(GateDto),
  artifacts: z.array(ArtifactDto.omit({ content: true })),
  tests: TestSummary.nullable(),
  /** Each gate's check, once its stage has finished. */
  gateChecks: z.partialRecord(Gate, GateCheck).default({}),
  /** The PM's questions to the owner, oldest round first (FR-033). */
  questions: z.array(QuestionRound).default([]),
});

// ---------- QA evidence ----------

/** One step of a QA check, as run: what was done (input) and whether it held. */
export const EvidenceStep = z.object({
  text: z.string(),
  ok: z.boolean(),
  error: z.string().optional(),
  /** The response, for HTTP requests (output). */
  output: z.string().optional(),
});

export const EvidenceCheck = z.object({
  criterion: z.string(),
  /** The criterion's text from the spec. */
  text: z.string().default(''),
  title: z.string(),
  /**
   * `tested`: it can't be shown from outside the app, but QA named the tests that cover it and
   * the factory's own test run of the reviewed code passed with them in it.
   */
  status: z.enum(['passed', 'failed', 'tested', 'not_checked']),
  steps: z.array(EvidenceStep).default([]),
  /** Screenshots, as file names under the run's evidence. */
  shots: z.array(z.object({ file: z.string(), caption: z.string() })).default([]),
  /** Why it was not checked automatically, or what went wrong. */
  note: z.string().optional(),
  /** Test files that cover it, when it can't be shown in a browser or over HTTP. */
  tests: z.array(z.string()).optional(),
});
export type EvidenceCheck = z.infer<typeof EvidenceCheck>;

/** The content of an `evidence` artifact. */
export const EvidenceReport = z.object({
  target: z.enum(['preview', 'live']),
  url: z.string(),
  checks: z.array(EvidenceCheck),
});
export type EvidenceReport = z.infer<typeof EvidenceReport>;
export type RunDetailDto = z.infer<typeof RunDetailDto>;

// ---------- Settings ----------

/** The stages whose agent model can be chosen. */
export const ModelStage = z.enum(['spec', 'design', 'build', 'review', 'qa']);
export type ModelStage = z.infer<typeof ModelStage>;

/** A Claude model alias or id for `claude --model`, or null for the CLI's default. */
export const ModelChoice = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9.\-[\]]{0,63}$/, 'not a model name')
  .nullable();

/** "auto": the factory asks the owner only when the gate's check says so. */
export const GatePolicy = z.enum(['auto', 'always']);
export type GatePolicy = z.infer<typeof GatePolicy>;

export const SettingsDto = z.object({
  models: z.partialRecord(ModelStage, ModelChoice).default({}),
  gates: z
    .object({
      spec: GatePolicy.default('auto'),
      design: GatePolicy.default('auto'),
      release: GatePolicy.default('auto'),
    })
    .prefault({}),
  rules: z
    .object({
      /** Agents write no comments in code; review sends back any that appear. */
      noComments: z.boolean().default(true),
    })
    .prefault({}),
});
export type SettingsDto = z.infer<typeof SettingsDto>;
export type SettingsInput = z.input<typeof SettingsDto>;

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

/** Whether a project's deployed app answers right now, and any relaunch in progress. */
export const AppStatusDto = z.object({
  url: z.string(),
  up: z.boolean(),
  relaunching: z.boolean(),
  /** Why the last relaunch failed, with the app's logs. */
  error: z.string().nullable(),
});
export type AppStatusDto = z.infer<typeof AppStatusDto>;

export const ApiError = z.object({ error: z.string(), details: z.unknown().optional() });
export type ApiError = z.infer<typeof ApiError>;

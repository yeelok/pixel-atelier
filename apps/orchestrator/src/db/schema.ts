import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const id = () => text('id').primaryKey();

export const projects = pgTable('projects', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  color: text('color').notNull(),
  /** Remote URL on the git service (null until created for greenfield apps). */
  repoUrl: text('repo_url'),
  gitProvider: text('git_provider').notNull().default('github'),
  /** Default branch of the remote repo. */
  defaultBranch: text('default_branch').notNull().default('main'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const runs = pgTable(
  'runs',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    title: text('title').notNull(),
    kind: text('kind', { enum: ['greenfield', 'feature'] }).notNull(),
    input: text('input').notNull(),
    stage: text('stage').notNull(),
    resumeStage: text('resume_stage'),
    pausedReason: text('paused_reason'),
    /** XState persisted snapshot of the run machine. */
    snapshot: jsonb('snapshot'),
    /** Bumped whenever a stage job is (re)scheduled; stale jobs are dropped. */
    jobEpoch: integer('job_epoch').notNull().default(0),
    branch: text('branch'),
    /** Commit the run started from; the diff base for review. */
    baseCommit: text('base_commit'),
    previewPort: integer('preview_port'),
    prNumber: integer('pr_number'),
    prUrl: text('pr_url'),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    turns: integer('turns').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** Watchdog: last time the run made progress (new commit or changed test results). */
    lastProgressAt: ts('last_progress_at').notNull().defaultNow(),
    /** When the owner cleared the finished run from the Runs list (it is kept, just hidden). */
    clearedAt: ts('cleared_at'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('runs_stage_idx').on(t.stage), index('runs_project_idx').on(t.projectId)],
);

export const gates = pgTable(
  'gates',
  {
    id: id(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id),
    gate: text('gate', { enum: ['spec', 'design', 'release'] }).notNull(),
    status: text('status', { enum: ['open', 'approved', 'rejected'] })
      .notNull()
      .default('open'),
    comment: text('comment'),
    comments: jsonb('comments')
      .$type<{ artifactId: string; line: number; text: string }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    openedAt: ts('opened_at').notNull().defaultNow(),
    decidedAt: ts('decided_at'),
  },
  (t) => [index('gates_run_idx').on(t.runId)],
);

export const artifacts = pgTable(
  'artifacts',
  {
    id: id(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    stage: text('stage').notNull(),
    content: text('content').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('artifacts_run_idx').on(t.runId)],
);

/** Append-only domain event log (FR-022); replayed for SSE catch-up and time-lapse. */
export const events = pgTable(
  'events',
  {
    id: id(),
    ts: ts('ts').notNull(),
    runId: text('run_id'),
    projectId: text('project_id'),
    agentId: text('agent_id'),
    type: text('type').notNull(),
    data: jsonb('data').notNull(),
  },
  (t) => [index('events_run_idx').on(t.runId)],
);

export const notifications = pgTable('notifications', {
  id: id(),
  runId: text('run_id'),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  read: boolean('read').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
});

/** Ports handed out to previews and deployed apps (NFR-012). */
export const ports = pgTable('ports', {
  port: integer('port').primaryKey(),
  /** "preview:<runId>" or "app:<projectId>". */
  owner: text('owner').notNull().unique(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const deployments = pgTable(
  'deployments',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id),
    port: integer('port').notNull(),
    url: text('url').notNull(),
    containerName: text('container_name').notNull(),
    status: text('status', { enum: ['running', 'stopped', 'failed'] }).notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('deployments_container_idx').on(t.containerName, t.createdAt)],
);

/** Per-project secrets, AES-256-GCM encrypted with the factory master key (NFR-007). */
export const secrets = pgTable(
  'secrets',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id),
    name: text('name').notNull(),
    ciphertext: text('ciphertext').notNull(),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('secrets_project_name_idx').on(t.projectId, t.name)],
);

/** Small key/value settings: usage-limit state, etc. */
export const kv = pgTable('kv', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

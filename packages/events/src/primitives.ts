import { z } from 'zod';

/** Pipeline stages of a run (architecture overview §4). */
export const Stage = z.enum([
  'queued',
  'spec',
  /** The PM asked the owner questions and waits for the answers (FR-033). */
  'questions',
  'gate_spec',
  'design',
  'gate_design',
  'build',
  'review',
  'gate_release',
  'deploy',
  'done',
  'paused',
  'failed',
]);
export type Stage = z.infer<typeof Stage>;

/** Stages where an agent is working (the run holds a scheduler slot). */
export const WorkStage = z.enum(['spec', 'design', 'build', 'review', 'deploy']);
export type WorkStage = z.infer<typeof WorkStage>;

/** The three human approval gates (FR-008). */
export const Gate = z.enum(['spec', 'design', 'release']);
export type Gate = z.infer<typeof Gate>;

/** Core team roles that sit at fixed desks in the office (FR-021). */
export const AgentRole = z.enum(['pm', 'architect', 'engineer', 'qa', 'reviewer', 'devops']);
export type AgentRole = z.infer<typeof AgentRole>;

/** What an agent is doing right now; drives the status light above its head. */
export const AgentStatus = z.enum(['working', 'thinking', 'waiting', 'stuck', 'idle', 'on_break']);
export type AgentStatus = z.infer<typeof AgentStatus>;

/** Crockford base32 ULID: sortable by time. */
export const Ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'must be a ULID');

/** Agent ids are a role ("engineer") or a temp hire ("temp-engineer-1"). */
export const AgentId = z
  .string()
  .regex(/^(temp-)?[a-z]+(-\d+)?$/, 'must be a role or temp hire id');

/** Run kinds: a new app from an idea (FR-001) or a change to an existing repo (FR-002). */
export const RunKind = z.enum(['greenfield', 'feature']);
export type RunKind = z.infer<typeof RunKind>;

/** Artifacts a run produces; shown in gate views and the run timeline. */
export const ArtifactKind = z.enum([
  'spec',
  'design',
  'plan',
  'diff',
  'review',
  'tests',
  'acceptance',
  /** QA checks run in a browser against the app, with screenshots (preview, then live). */
  'evidence',
  'log',
]);
export type ArtifactKind = z.infer<typeof ArtifactKind>;

/** Inbox notification kinds (FR-019). */
export const NotificationKind = z.enum([
  'gate_ready',
  'run_paused',
  'run_failed',
  'run_done',
  'token_expiring',
]);
export type NotificationKind = z.infer<typeof NotificationKind>;

import { z } from 'zod';

/** Pipeline stages of a run (architecture overview §4). */
export const Stage = z.enum([
  'queued',
  'spec',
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

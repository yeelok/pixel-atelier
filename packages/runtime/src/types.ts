import type { AgentRole } from '@pixel-atelier/events';

/** How agents authenticate (ADR-0002). */
export type RuntimeMode = 'cli-subscription' | 'api-key' | 'fake';

export type AgentUsage = {
  costUsd: number;
  durationMs: number;
  turns: number;
  inputTokens: number;
  outputTokens: number;
};

export const ZERO_USAGE: AgentUsage = {
  costUsd: 0,
  durationMs: 0,
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
};

export function addUsage(a: AgentUsage, b: AgentUsage): AgentUsage {
  return {
    costUsd: a.costUsd + b.costUsd,
    durationMs: a.durationMs + b.durationMs,
    turns: a.turns + b.turns,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}

/** Live activity from an agent, mapped from the CLI stream for speech bubbles and desk monitors. */
export type AgentActivity =
  | { type: 'started'; model: string | null; sessionId: string | null }
  | { type: 'thinking' }
  | { type: 'text'; text: string }
  | { type: 'tool_use'; tool: string; summary: string }
  | { type: 'tool_result'; isError: boolean }
  | { type: 'rate_limit'; status: 'allowed' | 'warning' | 'rejected'; resetsAt: Date | null };

export type AgentErrorKind =
  'usage_limit' | 'auth' | 'max_turns' | 'api' | 'crash' | 'timeout' | 'aborted';

export type AgentError = {
  kind: AgentErrorKind;
  message: string;
  /** When a usage limit resets, if the CLI said so. */
  resetsAt: Date | null;
};

export type AgentResult = {
  ok: boolean;
  /** Final assistant text (the CLI's `result`). */
  text: string;
  usage: AgentUsage;
  sessionId: string | null;
  error: AgentError | null;
};

export type AgentRequest = {
  runId: string;
  agentId: string;
  role: AgentRole;
  /** Workspace directory as the orchestrator sees it. */
  workspaceDir: string;
  /** The task for this invocation (sent on stdin). */
  prompt: string;
  /** Role instructions appended to Claude Code's system prompt. */
  systemPrompt: string;
  model?: string;
  maxTurns?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Project secrets and other per-run environment (never auth; the runtime owns that). */
  env?: Record<string, string>;
  /** `apps` lets the QA agent reach previews and deployed apps. */
  network?: 'agent' | 'apps';
  /**
   * Shell commands the agent may run without asking, as Claude Code Bash rules (`npm test *`).
   * Only needed where the CLI asks before running commands (local development, ADR-0008).
   */
  allowedCommands?: string[];
};

/** Runs one agent invocation to completion. */
export interface ModelRuntime {
  readonly mode: RuntimeMode;
  run(request: AgentRequest, onActivity: (a: AgentActivity) => void): Promise<AgentResult>;
}

/** A process to run in the sandbox (a runner container in production). */
export type ProcessSpec = {
  /** argv; the first element is the executable. */
  cmd: string[];
  /** Workspace directory as the orchestrator sees it; the process runs inside it. */
  workspaceDir: string;
  env: Record<string, string>;
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Extra labels for bookkeeping (e.g. docker labels). */
  labels?: Record<string, string>;
  /** Network access profile; docker launchers map this to a network. */
  network?: 'agent' | 'apps' | 'none';
};

export type ProcessResult = {
  exitCode: number;
  timedOut: boolean;
  aborted: boolean;
};

/** Starts processes for agents and for untrusted commands (tests, builds, git commits). */
export interface Launcher {
  readonly kind: 'local' | 'docker' | 'fake';
  launch(
    spec: ProcessSpec,
    onStdoutLine: (line: string) => void,
    onStderr: (chunk: string) => void,
  ): Promise<ProcessResult>;
}

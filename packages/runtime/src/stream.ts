import type { AgentActivity, AgentError, AgentResult, AgentUsage } from './types.js';
import { ZERO_USAGE } from './types.js';

/**
 * Parses Claude Code's `--output-format stream-json --verbose` output, one JSON object per line.
 * Unknown message types are ignored so newer CLI versions don't break the factory.
 */
export class StreamParser {
  private sessionId: string | null = null;
  private finalResult: AgentResult | null = null;
  private rateLimitReset: Date | null = null;
  private rejectedByRateLimit = false;
  /** The CLI marked a message `"error": "authentication_failed"` (not logged in, expired). */
  private authFailed = false;
  private lastText = '';

  constructor(private readonly onActivity: (a: AgentActivity) => void) {}

  /** Feed one stdout line. Non-JSON lines are ignored. */
  push(line: string): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return;
    let msg: unknown;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(msg)) return;
    this.handle(msg);
  }

  /**
   * The outcome once the process exited. `exitCode` and flags come from the launcher and
   * explain a missing `result` message.
   */
  finish(exit: {
    exitCode: number;
    timedOut: boolean;
    aborted: boolean;
    stderr: string;
  }): AgentResult {
    if (exit.aborted) {
      return this.failed('aborted', 'Run was stopped');
    }
    if (exit.timedOut) {
      return this.failed('timeout', 'Agent timed out');
    }
    if (this.finalResult) {
      if (this.finalResult.error?.kind === 'usage_limit' && !this.finalResult.error.resetsAt) {
        this.finalResult.error.resetsAt = this.rateLimitReset;
      }
      return this.finalResult;
    }
    if (this.rejectedByRateLimit) {
      return this.failed('usage_limit', 'Usage limit reached', this.rateLimitReset);
    }
    if (this.authFailed) return this.failed('auth', this.lastText || 'Authentication failed');
    const detail = exit.stderr.trim().split('\n').slice(-5).join('\n');
    const classified = classifyError(detail, null);
    return this.failed(
      classified.kind === 'api' ? 'crash' : classified.kind,
      `Agent process exited with code ${String(exit.exitCode)} without a result${detail ? `: ${detail}` : ''}`,
      classified.resetsAt,
    );
  }

  private failed(
    kind: AgentError['kind'],
    message: string,
    resetsAt: Date | null = null,
  ): AgentResult {
    return {
      ok: false,
      text: this.lastText,
      usage: this.finalResult?.usage ?? { ...ZERO_USAGE },
      sessionId: this.sessionId,
      error: { kind, message, resetsAt },
    };
  }

  private handle(msg: Record<string, unknown>): void {
    const type = msg.type;
    if (typeof msg.session_id === 'string') this.sessionId = msg.session_id;

    if (type === 'system' && msg.subtype === 'init') {
      this.onActivity({
        type: 'started',
        model: typeof msg.model === 'string' ? msg.model : null,
        sessionId: this.sessionId,
      });
      return;
    }

    if (type === 'rate_limit_event' || isRecord(msg.rate_limit_info)) {
      this.handleRateLimit(msg.rate_limit_info);
      return;
    }

    if (msg.error === 'authentication_failed') this.authFailed = true;

    if (type === 'assistant' && isRecord(msg.message)) {
      for (const block of contentBlocks(msg.message)) {
        if (block.type === 'text' && typeof block.text === 'string') {
          this.lastText = block.text;
          this.onActivity({ type: 'text', text: block.text });
        } else if (block.type === 'thinking' || block.type === 'redacted_thinking') {
          this.onActivity({ type: 'thinking' });
        } else if (block.type === 'tool_use' && typeof block.name === 'string') {
          this.onActivity({
            type: 'tool_use',
            tool: block.name,
            summary: summarizeToolUse(block.name, isRecord(block.input) ? block.input : {}),
          });
        }
      }
      return;
    }

    if (type === 'user' && isRecord(msg.message)) {
      for (const block of contentBlocks(msg.message)) {
        if (block.type === 'tool_result') {
          this.onActivity({ type: 'tool_result', isError: block.is_error === true });
        }
      }
      return;
    }

    if (type === 'result') {
      this.finalResult = this.toResult(msg);
    }
  }

  private handleRateLimit(info: unknown): void {
    if (!isRecord(info)) return;
    const resetsAt = epochToDate(info.resetsAt);
    if (resetsAt) this.rateLimitReset = resetsAt;
    const status =
      info.status === 'rejected'
        ? 'rejected'
        : info.status === 'allowed_warning'
          ? 'warning'
          : 'allowed';
    if (status === 'rejected') this.rejectedByRateLimit = true;
    this.onActivity({ type: 'rate_limit', status, resetsAt });
  }

  private toResult(msg: Record<string, unknown>): AgentResult {
    const usage = readUsage(msg);
    const text = typeof msg.result === 'string' ? msg.result : this.lastText;
    const isError =
      msg.is_error === true || (msg.subtype !== undefined && msg.subtype !== 'success');
    if (!isError) {
      return { ok: true, text, usage, sessionId: this.sessionId, error: null };
    }
    let error: AgentError;
    if (msg.subtype === 'error_max_turns') {
      error = { kind: 'max_turns', message: 'Agent reached its turn limit', resetsAt: null };
    } else {
      const status = typeof msg.api_error_status === 'number' ? msg.api_error_status : null;
      error = this.authFailed
        ? { kind: 'auth', message: text || 'Authentication failed', resetsAt: null }
        : classifyError(text, status);
      if (this.rejectedByRateLimit && error.kind === 'api') {
        error = { kind: 'usage_limit', message: text || 'Usage limit reached', resetsAt: null };
      }
    }
    return { ok: false, text, usage, sessionId: this.sessionId, error };
  }
}

/** Classify an error message from the CLI. */
export function classifyError(
  message: string,
  apiStatus: number | null,
  now = new Date(),
): AgentError {
  const m = message.toLowerCase();
  if (
    apiStatus === 401 ||
    apiStatus === 403 ||
    m.includes('failed to authenticate') ||
    m.includes('invalid api key') ||
    m.includes('oauth') ||
    m.includes('please run /login') ||
    m.includes('not logged in') ||
    m.includes('authentication_failed') ||
    /"?loggedin"?\s*:\s*false/.test(m) ||
    /(login|session|token) (has )?expired/.test(m) ||
    m.includes('log in again')
  ) {
    return { kind: 'auth', message: message || 'Authentication failed', resetsAt: null };
  }
  if (
    apiStatus === 429 ||
    /usage limit|rate limit|limit reached|limit will reset|out of usage/.test(m)
  ) {
    return {
      kind: 'usage_limit',
      message: message || 'Usage limit reached',
      resetsAt: parseResetTime(message, now),
    };
  }
  return { kind: 'api', message: message || 'Agent failed', resetsAt: null };
}

/**
 * Find a reset time in a usage-limit message. Handles the legacy `...|<epoch seconds>` suffix
 * and "resets 3pm" / "resets at 3:30am" phrasing (taken as the next such local time).
 */
export function parseResetTime(message: string, now = new Date()): Date | null {
  const epoch = /\|(\d{10})\b/.exec(message);
  if (epoch?.[1]) return new Date(Number(epoch[1]) * 1000);
  const iso = /resets?(?: at)? (\d{4}-\d{2}-\d{2}T[\d:.]+Z)/i.exec(message);
  if (iso?.[1]) {
    const d = new Date(iso[1]);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const clock = /resets?(?: at)? (\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(message);
  if (clock?.[1] && clock[3]) {
    let hours = Number(clock[1]) % 12;
    if (clock[3].toLowerCase() === 'pm') hours += 12;
    const d = new Date(now);
    d.setHours(hours, Number(clock[2] ?? 0), 0, 0);
    if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    return d;
  }
  return null;
}

/** Short, human summary of a tool call for the office speech bubble (max 120 chars). */
export function summarizeToolUse(tool: string, input: Record<string, unknown>): string {
  const file = typeof input.file_path === 'string' ? basename(input.file_path) : null;
  const str = (k: string) => (typeof input[k] === 'string' ? input[k] : '');
  let s: string;
  switch (tool) {
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      s = `Editing ${file ?? 'a file'}`;
      break;
    case 'Write':
      s = `Writing ${file ?? 'a file'}`;
      break;
    case 'Read':
      s = `Reading ${file ?? 'a file'}`;
      break;
    case 'Bash': {
      const cmd = str('command').split('\n')[0] ?? '';
      if (/\b(test|vitest|jest|playwright|pytest)\b/.test(cmd)) s = 'Running tests…';
      else if (/\b(install|ci|add)\b/.test(cmd) && /\b(npm|pnpm|yarn)\b/.test(cmd))
        s = 'Installing dependencies';
      else if (/\bbuild\b/.test(cmd)) s = 'Building…';
      else s = `Running ${cmd}`;
      break;
    }
    case 'Grep':
      s = `Searching for ${str('pattern')}`;
      break;
    case 'Glob':
      s = `Looking for ${str('pattern')}`;
      break;
    case 'WebFetch':
      s = 'Reading docs online';
      break;
    case 'WebSearch':
      s = `Searching the web: ${str('query')}`;
      break;
    case 'TodoWrite':
      s = 'Planning next steps';
      break;
    case 'Task':
    case 'Agent':
      s = 'Delegating a subtask';
      break;
    default:
      s = `Using ${tool}`;
  }
  s = s.trim();
  return s.length > 120 ? `${s.slice(0, 117)}…` : s || `Using ${tool}`;
}

function readUsage(msg: Record<string, unknown>): AgentUsage {
  const u = isRecord(msg.usage) ? msg.usage : {};
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    costUsd: n(msg.total_cost_usd),
    durationMs: Math.round(n(msg.duration_ms)),
    turns: Math.round(n(msg.num_turns)),
    inputTokens: Math.round(
      n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens),
    ),
    outputTokens: Math.round(n(u.output_tokens)),
  };
}

function contentBlocks(message: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(message.content) ? message.content.filter(isRecord) : [];
}

function epochToDate(v: unknown): Date | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  // Seconds vs milliseconds.
  return new Date(v < 1e12 ? v * 1000 : v);
}

function basename(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] ?? path;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

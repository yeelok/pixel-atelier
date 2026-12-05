import { StreamParser } from './stream.js';
import type {
  AgentActivity,
  AgentRequest,
  AgentResult,
  Launcher,
  ModelRuntime,
  RuntimeMode,
} from './types.js';

export type CliAuth =
  /**
   * Subscription OAuth token from `claude setup-token` (default, ADR-0002). A function is
   * called before every run, so a token replaced on disk is used without a restart.
   */
  | { mode: 'cli-subscription'; oauthToken: string | (() => string) }
  /**
   * Subscription auth already present where the CLI runs (e.g. a developer's own `claude login`).
   * Only for local development; nothing is injected.
   */
  | { mode: 'cli-subscription'; oauthToken: null }
  /** Paid API-key fallback (ADR-0002, ADR-0004). */
  | { mode: 'api-key'; apiKey: string };

export type CliRuntimeOptions = {
  launcher: Launcher;
  auth: CliAuth;
  /** Path or name of the Claude Code binary inside the sandbox. */
  binary?: string;
  /**
   * `bypassPermissions` is only safe inside an isolated runner container (non-root, no host
   * mounts). `auto` lets Claude's own checks decide (the factory VM, ADR-0009). A laptop uses
   * `acceptEdits` with an allow-list of commands (ADR-0008).
   */
  permissionMode: 'bypassPermissions' | 'auto' | 'acceptEdits';
  defaultModel?: string;
  defaultMaxTurns?: number;
  /** Extra environment passed to the CLI (never secrets other than the auth above). */
  extraEnv?: Record<string, string>;
};

export class AuthPolicyError extends Error {}

/**
 * Runs agents with the unmodified Claude Code CLI in headless mode (`claude -p`), reading
 * the prompt from stdin and parsing `stream-json` output.
 */
export class CliRuntime implements ModelRuntime {
  readonly mode: RuntimeMode;

  constructor(private readonly options: CliRuntimeOptions) {
    this.mode = options.auth.mode;
  }

  /** Environment for the CLI process. Enforces the no-API-key rule in subscription mode. */
  buildEnv(requestEnv: Record<string, string> = {}): Record<string, string> {
    const env: Record<string, string> = { ...requestEnv, ...this.options.extraEnv };
    // Per-request env may never carry auth; only the configured auth below is used.
    for (const k of Object.keys(requestEnv)) {
      if (
        k === 'ANTHROPIC_API_KEY' ||
        k === 'CLAUDE_CODE_OAUTH_TOKEN' ||
        k === 'ANTHROPIC_AUTH_TOKEN'
      ) {
        throw new AuthPolicyError(`${k} must not be passed as run environment`);
      }
    }
    const auth = this.options.auth;
    if (auth.mode === 'api-key') {
      if (!auth.apiKey) throw new AuthPolicyError('api-key mode needs ANTHROPIC_API_KEY');
      delete env.CLAUDE_CODE_OAUTH_TOKEN;
      env.ANTHROPIC_API_KEY = auth.apiKey;
    } else {
      if ('ANTHROPIC_API_KEY' in env) {
        throw new AuthPolicyError(
          'ANTHROPIC_API_KEY must not be set in cli-subscription mode (it would bill the API)',
        );
      }
      if (auth.oauthToken !== null) {
        const token = currentToken(auth.oauthToken);
        if (!token) throw new AuthPolicyError('cli-subscription mode needs an OAuth token');
        env.CLAUDE_CODE_OAUTH_TOKEN = token;
      }
    }
    // Keep the CLI quiet and non-interactive in the sandbox.
    env.CI = 'true';
    env.DISABLE_AUTOUPDATER = '1';
    return env;
  }

  buildArgs(request: AgentRequest): string[] {
    const args = [
      this.options.binary ?? 'claude',
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      this.options.permissionMode,
      '--append-system-prompt',
      request.systemPrompt,
    ];
    const model = request.model ?? this.options.defaultModel;
    if (model) args.push('--model', model);
    const maxTurns = request.maxTurns ?? this.options.defaultMaxTurns;
    if (maxTurns) args.push('--max-turns', String(maxTurns));
    // Headless runs can't answer a permission prompt, so a command that needs one just fails.
    const commands = request.allowedCommands ?? [];
    if (this.options.permissionMode === 'acceptEdits' && commands.length > 0) {
      args.push('--allowedTools', ...commands.map((c) => `Bash(${c})`));
    }
    return args;
  }

  async run(request: AgentRequest, onActivity: (a: AgentActivity) => void): Promise<AgentResult> {
    const parser = new StreamParser(onActivity);
    let stderr = '';
    const exit = await this.options.launcher.launch(
      {
        cmd: this.buildArgs(request),
        workspaceDir: request.workspaceDir,
        env: this.buildEnv(request.env),
        stdin: request.prompt,
        network: request.network ?? 'agent',
        labels: { 'pixel-atelier.run': request.runId, 'pixel-atelier.agent': request.agentId },
        ...(request.timeoutMs !== undefined && { timeoutMs: request.timeoutMs }),
        ...(request.signal !== undefined && { signal: request.signal }),
      },
      (line) => {
        parser.push(line);
      },
      (chunk) => {
        stderr = (stderr + chunk).slice(-8_000);
      },
    );
    return parser.finish({ ...exit, stderr });
  }
}

function currentToken(source: string | (() => string)): string {
  if (typeof source === 'string') return source;
  try {
    return source();
  } catch (err) {
    // The reader's message names the file, never its contents.
    const why = err instanceof Error ? err.message : String(err);
    throw new AuthPolicyError(`the Claude token could not be read (${why})`, { cause: err });
  }
}

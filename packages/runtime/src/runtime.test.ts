import { readFileSync } from 'node:fs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AuthPolicyError,
  CliRuntime,
  FakeLauncher,
  LocalLauncher,
  StreamParser,
  classifyError,
  parseResetTime,
  summarizeToolUse,
  type AgentActivity,
  type AgentRequest,
} from './index.js';

// auth-error.jsonl (v2.1.299) and not-logged-in.jsonl (v2.1.335) are real CLI output, sanitized.
// The other fixtures are hand-written from the documented stream-json shapes.
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8').split('\n');

function parse(lines: string[]) {
  const activity: AgentActivity[] = [];
  const parser = new StreamParser((a) => activity.push(a));
  for (const l of lines) parser.push(l);
  return {
    activity,
    result: parser.finish({ exitCode: 0, timedOut: false, aborted: false, stderr: '' }),
  };
}

const request: AgentRequest = {
  runId: '01JF0000000000000000000000',
  agentId: 'engineer',
  role: 'engineer',
  workspaceDir: '/tmp/ws',
  prompt: 'Build it',
  systemPrompt: 'You are the engineer.',
};

describe('StreamParser', () => {
  it('maps a successful run to activity and usage', () => {
    const { activity, result } = parse(fixture('success.jsonl'));
    expect(result.ok).toBe(true);
    expect(result.text).toBe('All tests pass.');
    expect(result.sessionId).toBe('s-1');
    expect(result.usage).toEqual({
      costUsd: 0.4213,
      durationMs: 45210,
      turns: 7,
      inputTokens: 24200,
      outputTokens: 2100,
    });
    const tools = activity.flatMap((a) => (a.type === 'tool_use' ? [a.summary] : []));
    expect(tools).toEqual(['Reading spec.md', 'Editing page.tsx', 'Running tests…']);
    expect(activity[0]).toEqual({ type: 'started', model: 'claude-sonnet-5-5', sessionId: 's-1' });
    expect(activity.some((a) => a.type === 'thinking')).toBe(true);
    expect(activity.some((a) => a.type === 'tool_result' && a.isError)).toBe(true);
  });

  it('classifies the real auth failure output', () => {
    const { result } = parse(fixture('auth-error.jsonl'));
    expect(result.ok).toBe(false);
    expect(result.error?.kind).toBe('auth');
  });

  it('classifies the real not-logged-in output', () => {
    const { result } = parse(fixture('not-logged-in.jsonl'));
    expect(result.ok).toBe(false);
    expect(result.error?.kind).toBe('auth');
  });

  it("trusts the CLI's own authentication_failed marker over the wording", () => {
    const { result } = parse([
      '{"type":"assistant","message":{"model":"<synthetic>","content":[{"type":"text","text":"Session ended"}]},"error":"authentication_failed"}',
      '{"type":"result","subtype":"success","is_error":true,"result":"Session ended"}',
    ]);
    expect(result.error?.kind).toBe('auth');
  });

  it('classifies a CLI that exits without a result because it is logged out', () => {
    const parser = new StreamParser(() => undefined);
    const result = parser.finish({
      exitCode: 1,
      timedOut: false,
      aborted: false,
      stderr: '{\n  "loggedIn": false,\n  "authMethod": "none"\n}\n',
    });
    expect(result.error?.kind).toBe('auth');
  });

  it('detects a usage limit and its reset time from rate_limit_event', () => {
    const { activity, result } = parse(fixture('usage-limit.jsonl'));
    expect(result.error?.kind).toBe('usage_limit');
    expect(result.error?.resetsAt?.toISOString()).toBe('2026-12-03T16:00:00.000Z');
    expect(activity.some((a) => a.type === 'rate_limit' && a.status === 'rejected')).toBe(true);
  });

  it('ignores junk and unknown message types', () => {
    const { result } = parse(['not json', '{"type":"something_new"}', '{bad json']);
    expect(result.ok).toBe(false);
    expect(result.error?.kind).toBe('crash');
  });

  it('reports max turns', () => {
    const { result } = parse([
      '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":50}',
    ]);
    expect(result.error?.kind).toBe('max_turns');
    expect(result.usage.turns).toBe(50);
  });

  it('reports timeout and abort ahead of a result', () => {
    const parser = new StreamParser(() => undefined);
    expect(
      parser.finish({ exitCode: 143, timedOut: true, aborted: false, stderr: '' }).error?.kind,
    ).toBe('timeout');
    expect(
      parser.finish({ exitCode: 143, timedOut: false, aborted: true, stderr: '' }).error?.kind,
    ).toBe('aborted');
  });
});

describe('classifyError / parseResetTime', () => {
  const now = new Date('2026-12-03T10:00:00');

  it('parses the legacy epoch suffix', () => {
    expect(parseResetTime('Claude AI usage limit reached|1796313600')?.toISOString()).toBe(
      '2026-12-03T16:00:00.000Z',
    );
  });

  it('parses "resets 3pm" as the next local 3pm', () => {
    const d = parseResetTime('5-hour limit reached ∙ resets 3pm', now);
    expect(d?.getHours()).toBe(15);
    expect(d?.getDate()).toBe(3);
  });

  it('rolls "resets 9am" to tomorrow when already past', () => {
    const d = parseResetTime('limit reached, resets at 9:30am', now);
    expect(d?.getDate()).toBe(4);
    expect(d?.getMinutes()).toBe(30);
  });

  it('classifies HTTP statuses', () => {
    expect(classifyError('boom', 429).kind).toBe('usage_limit');
    expect(classifyError('boom', 401).kind).toBe('auth');
    expect(classifyError('OAuth session expired', null).kind).toBe('auth');
    expect(classifyError('{"loggedIn":false}', null).kind).toBe('auth');
    expect(classifyError('Your login has expired. Please log in again.', null).kind).toBe('auth');
    expect(classifyError('Overloaded', 529).kind).toBe('api');
  });
});

describe('summarizeToolUse', () => {
  it('keeps bubbles short', () => {
    expect(summarizeToolUse('Bash', { command: 'x'.repeat(300) }).length).toBeLessThanOrEqual(120);
    expect(summarizeToolUse('Write', { file_path: '/w/README.md' })).toBe('Writing README.md');
    expect(summarizeToolUse('Bash', { command: 'pnpm install' })).toBe('Installing dependencies');
    expect(summarizeToolUse('Mystery', {})).toBe('Using Mystery');
  });
});

describe('CliRuntime', () => {
  it('passes the prompt on stdin and injects the OAuth token', async () => {
    const launcher = new FakeLauncher(() => ({ stdout: fixture('success.jsonl') }));
    const rt = new CliRuntime({
      launcher,
      auth: { mode: 'cli-subscription', oauthToken: 'tok' },
      permissionMode: 'bypassPermissions',
      defaultMaxTurns: 80,
    });
    const result = await rt.run(request, () => undefined);
    expect(result.ok).toBe(true);
    const spec = launcher.specs[0];
    expect(spec?.stdin).toBe('Build it');
    expect(spec?.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('tok');
    expect(spec?.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(spec?.cmd).toEqual([
      'claude',
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'bypassPermissions',
      '--append-system-prompt',
      'You are the engineer.',
      '--max-turns',
      '80',
    ]);
  });

  it('asks for the OAuth token again on every run', async () => {
    const launcher = new FakeLauncher(() => ({ stdout: fixture('success.jsonl') }));
    let token = 'old';
    const rt = new CliRuntime({
      launcher,
      auth: { mode: 'cli-subscription', oauthToken: () => token },
      permissionMode: 'acceptEdits',
    });
    await rt.run(request, () => undefined);
    token = 'new';
    await rt.run(request, () => undefined);
    expect(launcher.specs.map((s) => s.env.CLAUDE_CODE_OAUTH_TOKEN)).toEqual(['old', 'new']);
  });

  it('lets agents run the allowed commands where the CLI would otherwise ask', () => {
    const make = (permissionMode: 'acceptEdits' | 'auto' | 'bypassPermissions') =>
      new CliRuntime({
        launcher: new FakeLauncher(),
        auth: { mode: 'cli-subscription', oauthToken: 'tok' },
        permissionMode,
      });
    const withCommands = { ...request, allowedCommands: ['npm test', 'npm test *'] };
    const args = make('acceptEdits').buildArgs(withCommands);
    expect(args.slice(args.indexOf('--allowedTools'))).toEqual([
      '--allowedTools',
      'Bash(npm test)',
      'Bash(npm test *)',
    ]);
    expect(make('acceptEdits').buildArgs(request)).not.toContain('--allowedTools');
    // Inside a runner container nothing asks, and in auto mode Claude's own checks decide.
    expect(make('bypassPermissions').buildArgs(withCommands)).not.toContain('--allowedTools');
    const auto = make('auto').buildArgs(withCommands);
    expect(
      auto.slice(auto.indexOf('--permission-mode'), auto.indexOf('--permission-mode') + 2),
    ).toEqual(['--permission-mode', 'auto']);
    expect(auto).not.toContain('--allowedTools');
  });

  it('turns an unreadable token into an AuthPolicyError', () => {
    const rt = new CliRuntime({
      launcher: new FakeLauncher(),
      auth: {
        mode: 'cli-subscription',
        oauthToken: () => {
          throw new Error('secret file is empty: /run/secrets/claude_oauth_token');
        },
      },
      permissionMode: 'acceptEdits',
    });
    expect(() => rt.buildEnv()).toThrow(
      new AuthPolicyError(
        'the Claude token could not be read (secret file is empty: /run/secrets/claude_oauth_token)',
      ),
    );
  });

  it('hard-fails if an API key leaks into subscription mode', () => {
    const rt = new CliRuntime({
      launcher: new FakeLauncher(),
      auth: { mode: 'cli-subscription', oauthToken: 'tok' },
      permissionMode: 'acceptEdits',
      extraEnv: { ANTHROPIC_API_KEY: 'sk-oops' },
    });
    expect(() => rt.buildEnv()).toThrow(AuthPolicyError);
  });

  it('refuses auth variables in per-run env', () => {
    const rt = new CliRuntime({
      launcher: new FakeLauncher(),
      auth: { mode: 'cli-subscription', oauthToken: 'tok' },
      permissionMode: 'acceptEdits',
    });
    expect(() => rt.buildEnv({ ANTHROPIC_API_KEY: 'sk' })).toThrow(AuthPolicyError);
    expect(rt.buildEnv({ STRIPE_KEY: 'x' }).STRIPE_KEY).toBe('x');
  });

  it('uses the API key in api-key mode and drops any OAuth token', () => {
    const rt = new CliRuntime({
      launcher: new FakeLauncher(),
      auth: { mode: 'api-key', apiKey: 'sk-test' },
      permissionMode: 'acceptEdits',
      extraEnv: { CLAUDE_CODE_OAUTH_TOKEN: 'tok' },
    });
    const env = rt.buildEnv();
    expect(env.ANTHROPIC_API_KEY).toBe('sk-test');
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(rt.mode).toBe('api-key');
  });
});

describe('LocalLauncher', () => {
  it('streams stdout lines, passes stdin and does not leak host env', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-launch-'));
    writeFileSync(join(dir, 'x.txt'), 'hi');
    process.env.PA_SECRET_TEST = 'should-not-leak';
    const lines: string[] = [];
    const r = await new LocalLauncher().launch(
      {
        cmd: ['sh', '-c', 'cat; echo; cat x.txt; echo; echo "secret=${PA_SECRET_TEST:-none} v=$V"'],
        workspaceDir: dir,
        env: { V: '1' },
        stdin: 'from-stdin',
      },
      (l) => lines.push(l),
      () => undefined,
    );
    delete process.env.PA_SECRET_TEST;
    expect(r.exitCode).toBe(0);
    expect(lines).toEqual(['from-stdin', 'hi', 'secret=none v=1']);
  });

  it('times out long processes', async () => {
    const r = await new LocalLauncher().launch(
      { cmd: ['sleep', '5'], workspaceDir: tmpdir(), env: {}, timeoutMs: 100 },
      () => undefined,
      () => undefined,
    );
    expect(r.timedOut).toBe(true);
  });

  it('aborts on signal', async () => {
    const ac = new AbortController();
    setTimeout(() => {
      ac.abort();
    }, 50);
    const r = await new LocalLauncher().launch(
      { cmd: ['sleep', '5'], workspaceDir: tmpdir(), env: {}, signal: ac.signal },
      () => undefined,
      () => undefined,
    );
    expect(r.aborted).toBe(true);
  });
});

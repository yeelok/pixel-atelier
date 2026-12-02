import type {
  AgentActivity,
  AgentRequest,
  AgentResult,
  Launcher,
  ModelRuntime,
  ProcessResult,
  ProcessSpec,
} from './types.js';
import { ZERO_USAGE } from './types.js';

export type FakeScript = (
  request: AgentRequest,
  emit: (a: AgentActivity) => void,
) => Promise<Partial<AgentResult> | undefined> | Partial<AgentResult> | undefined;

/**
 * A scripted runtime for tests and for demoing the dashboard without Claude.
 * Each call runs the script; the default result is a success with a tiny usage figure.
 */
export class FakeRuntime implements ModelRuntime {
  readonly mode = 'fake' as const;
  readonly calls: AgentRequest[] = [];

  constructor(private script: FakeScript = () => undefined) {}

  setScript(script: FakeScript): void {
    this.script = script;
  }

  async run(request: AgentRequest, onActivity: (a: AgentActivity) => void): Promise<AgentResult> {
    this.calls.push(request);
    onActivity({ type: 'started', model: 'fake', sessionId: null });
    if (request.signal?.aborted) return aborted();
    const partial = (await this.script(request, onActivity)) ?? {};
    if (request.signal?.aborted) return aborted();
    return {
      ok: true,
      text: 'done',
      usage: { ...ZERO_USAGE, costUsd: 0.01, durationMs: 1000, turns: 1 },
      sessionId: null,
      error: null,
      ...partial,
    };
  }
}

function aborted(): AgentResult {
  return {
    ok: false,
    text: '',
    usage: { ...ZERO_USAGE },
    sessionId: null,
    error: { kind: 'aborted', message: 'Run was stopped', resetsAt: null },
  };
}

export type FakeProcessHandler = (
  spec: ProcessSpec,
) =>
  | { exitCode?: number; stdout?: string[]; stderr?: string }
  | Promise<{ exitCode?: number; stdout?: string[]; stderr?: string }>;

/** A launcher that records commands and answers with a handler. */
export class FakeLauncher implements Launcher {
  readonly kind = 'fake' as const;
  readonly specs: ProcessSpec[] = [];

  constructor(private handler: FakeProcessHandler = () => ({})) {}

  setHandler(handler: FakeProcessHandler): void {
    this.handler = handler;
  }

  async launch(
    spec: ProcessSpec,
    onStdoutLine: (line: string) => void,
    onStderr: (chunk: string) => void,
  ): Promise<ProcessResult> {
    this.specs.push(spec);
    const r = await this.handler(spec);
    for (const line of r.stdout ?? []) onStdoutLine(line);
    if (r.stderr) onStderr(r.stderr);
    return { exitCode: r.exitCode ?? 0, timedOut: false, aborted: spec.signal?.aborted ?? false };
  }
}

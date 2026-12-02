import type { TestSummary } from '@pixel-atelier/events';
import { COVERAGE_SUMMARY_PATH, TEST_REPORT_PATH, type AppManifest } from '@pixel-atelier/roles';
import type { Launcher } from '@pixel-atelier/runtime';

import { readWorkspaceFile } from '../workspace/safe-fs.js';

export type ShellResult = { exitCode: number; output: string; timedOut: boolean; aborted: boolean };

const OUTPUT_KEEP = 20_000;

/** Run a shell command in the sandbox with the workspace as cwd. Keeps the output tail. */
export async function runShell(
  launcher: Launcher,
  o: {
    workspaceDir: string;
    command: string;
    env?: Record<string, string>;
    network?: 'agent' | 'apps' | 'none';
    timeoutMs?: number;
    signal?: AbortSignal;
    labels?: Record<string, string>;
  },
): Promise<ShellResult> {
  let output = '';
  const append = (s: string) => {
    output = (output + s).slice(-OUTPUT_KEEP * 2);
  };
  const r = await launcher.launch(
    {
      cmd: ['sh', '-c', o.command],
      workspaceDir: o.workspaceDir,
      env: { CI: 'true', ...o.env },
      network: o.network ?? 'agent',
      ...(o.timeoutMs !== undefined && { timeoutMs: o.timeoutMs }),
      ...(o.signal && { signal: o.signal }),
      ...(o.labels && { labels: o.labels }),
    },
    (line) => {
      append(`${line}\n`);
    },
    append,
  );
  return { ...r, output: output.slice(-OUTPUT_KEEP) };
}

export type VerifyStep = 'install' | 'test' | 'build';

export type VerifyResult = {
  ok: boolean;
  failedStep: VerifyStep | null;
  /** Output of the failed step, or of the test step when everything passed. */
  output: string;
  tests: TestSummary | null;
  aborted: boolean;
};

const STEP_TIMEOUT: Record<VerifyStep, number> = {
  install: 20 * 60_000,
  test: 30 * 60_000,
  build: 20 * 60_000,
};

/**
 * The factory's own CI (FR-006): install, test and build with the manifest's commands in the
 * sandbox, then read the test report the project wrote.
 */
export async function verify(
  launcher: Launcher,
  o: {
    workspaceDir: string;
    manifest: AppManifest;
    env: Record<string, string>;
    signal: AbortSignal;
    labels?: Record<string, string>;
  },
): Promise<VerifyResult> {
  const steps: [VerifyStep, string][] = [
    ['install', o.manifest.install],
    ['test', `mkdir -p .pixel-atelier && ${o.manifest.test}`],
  ];
  if (o.manifest.build) steps.push(['build', o.manifest.build]);

  let testOutput = '';
  let durationMs = 0;
  for (const [step, command] of steps) {
    const started = Date.now();
    const r = await runShell(launcher, {
      workspaceDir: o.workspaceDir,
      command,
      env: o.env,
      timeoutMs: STEP_TIMEOUT[step],
      signal: o.signal,
      ...(o.labels && { labels: o.labels }),
    });
    if (step === 'test') {
      testOutput = r.output;
      durationMs = Date.now() - started;
    }
    if (r.aborted) {
      return { ok: false, failedStep: step, output: r.output, tests: null, aborted: true };
    }
    if (r.exitCode !== 0 || r.timedOut) {
      const tests = step === 'test' ? await readTestSummary(o.workspaceDir, durationMs) : null;
      const why = r.timedOut
        ? `\`${step}\` timed out`
        : `\`${step}\` exited with code ${String(r.exitCode)}`;
      return {
        ok: false,
        failedStep: step,
        output: `${why}: ${command}\n\n${r.output}`,
        tests,
        aborted: false,
      };
    }
  }
  return {
    ok: true,
    failedStep: null,
    output: testOutput,
    tests: await readTestSummary(o.workspaceDir, durationMs),
    aborted: false,
  };
}

/** Parse a Jest/Vitest JSON report and an istanbul coverage summary, if present. */
export async function readTestSummary(
  workspaceDir: string,
  fallbackDurationMs: number,
): Promise<TestSummary | null> {
  const raw = await readWorkspaceFile(workspaceDir, TEST_REPORT_PATH, 20_000_000);
  if (!raw) return null;
  let report: Record<string, unknown>;
  try {
    report = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const n = (k: string) => (typeof report[k] === 'number' ? report[k] : 0);
  let coveragePercent: number | null = null;
  const cov = await readWorkspaceFile(workspaceDir, COVERAGE_SUMMARY_PATH, 5_000_000);
  if (cov) {
    try {
      const pct = (JSON.parse(cov) as { total?: { lines?: { pct?: unknown } } }).total?.lines?.pct;
      if (typeof pct === 'number') coveragePercent = pct;
    } catch {
      /* ignore */
    }
  }
  return {
    passed: n('numPassedTests'),
    failed: n('numFailedTests'),
    skipped: n('numPendingTests') + n('numTodoTests'),
    durationMs: fallbackDurationMs,
    coveragePercent,
  };
}

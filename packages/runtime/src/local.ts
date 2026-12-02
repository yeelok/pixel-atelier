import { spawn } from 'node:child_process';

import type { Launcher, ProcessResult, ProcessSpec } from './types.js';

const DEFAULT_INHERITED = ['PATH', 'HOME', 'USER', 'LANG', 'TMPDIR', 'TERM', 'SHELL'];

/**
 * Runs processes directly on this machine. **Development only**: there is no isolation, so the
 * factory refuses to use it unless explicitly configured (NFR-007).
 */
export class LocalLauncher implements Launcher {
  readonly kind = 'local';

  /** @param inheritEnv host variables passed through (everything else is dropped). */
  constructor(private readonly inheritEnv: string[] = DEFAULT_INHERITED) {}

  launch(
    spec: ProcessSpec,
    onStdoutLine: (line: string) => void,
    onStderr: (chunk: string) => void,
  ): Promise<ProcessResult> {
    const [command, ...args] = spec.cmd;
    if (!command) return Promise.reject(new Error('empty command'));

    const env: Record<string, string> = {};
    for (const key of this.inheritEnv) {
      const v = process.env[key];
      if (v !== undefined) env[key] = v;
    }
    Object.assign(env, spec.env);

    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: spec.workspaceDir,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let timedOut = false;
      let aborted = false;
      let buffer = '';

      const kill = () => {
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
      };
      const timer =
        spec.timeoutMs !== undefined
          ? setTimeout(() => {
              timedOut = true;
              kill();
            }, spec.timeoutMs)
          : null;
      const onAbort = () => {
        aborted = true;
        kill();
      };
      if (spec.signal?.aborted) onAbort();
      spec.signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          onStdoutLine(buffer.slice(0, idx));
          buffer = buffer.slice(idx + 1);
        }
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', onStderr);
      child.on('error', (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        if (timer) clearTimeout(timer);
        spec.signal?.removeEventListener('abort', onAbort);
        if (buffer) onStdoutLine(buffer);
        resolve({ exitCode: code ?? 1, timedOut, aborted });
      });

      child.stdin.on('error', () => {
        /* process may exit before reading stdin */
      });
      child.stdin.end(spec.stdin ?? '');
    });
  }
}

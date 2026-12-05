import { execFile } from 'node:child_process';

import type { ContainerManager, ContainerSpec } from './containers.js';

const BUILD_TIMEOUT_MS = 15 * 60_000;
const COMMAND_TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 4000;
const LABEL = 'pixel-atelier';

/** What the docker CLI needs from the orchestrator's environment to find its daemon. */
const DOCKER_ENV = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG'];

export type DockerRun = (
  args: string[],
  opts?: { env?: Record<string, string>; timeoutMs?: number },
) => Promise<{ ok: boolean; output: string }>;

/** Runs the docker CLI; never throws, so callers decide what a failure means. */
export const dockerCli: DockerRun = (args, opts = {}) =>
  new Promise((resolve) => {
    const env: Record<string, string> = {};
    for (const k of DOCKER_ENV) {
      const v = process.env[k];
      if (v !== undefined) env[k] = v;
    }
    execFile(
      'docker',
      args,
      {
        env: { ...env, ...opts.env },
        timeout: opts.timeoutMs ?? COMMAND_TIMEOUT_MS,
        maxBuffer: 20_000_000,
      },
      (err, stdout, stderr) => {
        resolve({ ok: !err, output: `${stdout}${stderr}`.trim() });
      },
    );
  });

const tail = (s: string) => (s.length > MAX_OUTPUT ? `…${s.slice(-MAX_OUTPUT)}` : s);

/** The image an app container runs: one per container name, rebuilt on every start. */
export const imageName = (name: string) => `pixel-atelier/${name}:latest`;

/**
 * Previews and deployed apps built from each app's own `Dockerfile` (ADR-0009). The app's code
 * is the build context; the container gets the app's settings and `PORT`, and publishes its port
 * on the host so the owner can open it. Containers outlive the orchestrator, so a restart leaves
 * previews and apps running.
 */
export class DockerfileContainers implements ContainerManager {
  readonly kind = 'dockerfile' as const;

  constructor(private readonly docker: DockerRun = dockerCli) {}

  async start(spec: ContainerSpec): Promise<void> {
    const image = imageName(spec.name);
    const built = await this.docker(
      ['build', '--progress=plain', '--label', `${LABEL}=app`, '--tag', image, spec.dir],
      { timeoutMs: BUILD_TIMEOUT_MS },
    );
    if (!built.ok) {
      throw new Error(`Building the app's Dockerfile failed:\n\n${tail(built.output)}`);
    }
    await this.docker(['rm', '--force', spec.name]);
    const env = { ...spec.env, PORT: String(spec.containerPort) };
    const labels = { [LABEL]: 'app', ...spec.labels };
    const started = await this.docker(
      [
        'run',
        '--detach',
        '--name',
        spec.name,
        // Values come from the CLI's own environment, so they never show in a process list.
        ...Object.keys(env).flatMap((k) => ['--env', k]),
        ...Object.entries(labels).flatMap(([k, v]) => ['--label', `${k}=${v}`]),
        '--publish',
        `${String(spec.hostPort)}:${String(spec.containerPort)}`,
        '--restart',
        spec.restart ? 'unless-stopped' : 'no',
        image,
      ],
      { env },
    );
    if (!started.ok) throw new Error(`Starting the app container failed: ${tail(started.output)}`);
    // The image this one replaced is now untagged; nothing else uses it.
    await this.docker(['image', 'prune', '--force', '--filter', `label=${LABEL}=app`]);
  }

  /** The container and its image: a preview's image is never run again. */
  async remove(name: string): Promise<void> {
    await this.docker(['rm', '--force', name]);
    await this.docker(['image', 'rm', '--force', imageName(name)]);
  }

  async isRunning(name: string): Promise<boolean> {
    const r = await this.docker(['inspect', '--format', '{{.State.Running}}', name]);
    return r.ok && r.output === 'true';
  }

  /** The orchestrator runs on the same machine, so the published port answers on loopback. */
  async probe(
    _name: string,
    _containerPort: number,
    hostPort: number,
    path: string,
  ): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${String(hostPort)}${path}`, {
        signal: AbortSignal.timeout(4000),
        redirect: 'manual',
      });
      return res.status >= 200 && res.status < 400;
    } catch {
      return false;
    }
  }

  async logs(name: string, lines: number): Promise<string> {
    const r = await this.docker(['logs', '--tail', String(lines), name]);
    return r.output;
  }

  async list(label: string, value: string): Promise<string[]> {
    const r = await this.docker([
      'ps',
      '--all',
      '--filter',
      `label=${label}=${value}`,
      '--format',
      '{{.Names}}',
    ]);
    return r.ok ? r.output.split('\n').filter(Boolean) : [];
  }
}

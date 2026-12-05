import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { composeOverride, composeServices, DEFAULT_SERVICE, findComposeFile } from './compose.js';
import type { ContainerManager, ContainerSpec } from './containers.js';

const BUILD_TIMEOUT_MS = 15 * 60_000;
const COMMAND_TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 4000;
const LABEL = 'pixel-atelier';

/** What the docker CLI needs from the orchestrator's environment to find its daemon. */
const DOCKER_ENV = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG'];

export type DockerRun = (
  args: string[],
  opts?: { env?: Record<string, string>; timeoutMs?: number; cwd?: string },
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
        ...(opts.cwd && { cwd: opts.cwd }),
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
 * Compose commands that act on a project by name alone run here, so a compose file in the
 * orchestrator's own folder is never picked up.
 */
const NEUTRAL_DIR = tmpdir();

/**
 * Previews and deployed apps built from each app's own `Dockerfile` (ADR-0009), or run as a
 * compose project from its `compose.yaml` (ADR-0010). The app's code is the build context; the
 * container that serves the app gets the app's settings and `PORT`, and publishes its port on
 * the host so the owner can open it. Containers outlive the orchestrator, so a restart leaves
 * previews and apps running.
 *
 * A compose app's serving container is named like a Dockerfile app's container, so state,
 * probes and listing work the same for both.
 */
export class DockerfileContainers implements ContainerManager {
  readonly kind = 'dockerfile' as const;

  constructor(private readonly docker: DockerRun = dockerCli) {}

  async start(spec: ContainerSpec): Promise<void> {
    const composeFile = await findComposeFile(spec.dir);
    if (composeFile) {
      await this.startCompose(spec, composeFile);
      return;
    }
    const image = imageName(spec.name);
    const built = await this.docker(
      ['build', '--progress=plain', '--label', `${LABEL}=app`, '--tag', image, spec.dir],
      { timeoutMs: BUILD_TIMEOUT_MS },
    );
    if (!built.ok) {
      throw new Error(`Building the app's Dockerfile failed:\n\n${tail(built.output)}`);
    }
    // A compose project of the same name, left from before the app dropped its compose.yaml.
    await this.composeDown(spec.name, { keepData: true });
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

  /**
   * The app's own file plus the factory's override, as one compose project named after the
   * container. Built before anything stops, so a broken build leaves the running app alone.
   */
  private async startCompose(spec: ContainerSpec, composeFile: string): Promise<void> {
    const env = { ...spec.env, PORT: String(spec.containerPort) };
    // The app's settings are there for interpolation too, e.g. a database password.
    const project = ['compose', '--project-directory', spec.dir, '--project-name', spec.name];
    const config = await this.docker([...project, '--file', composeFile, 'config', '--services'], {
      env,
    });
    const services = config.ok ? composeServices(config.output) : [];
    if (services.length === 0) {
      throw new Error(`The app's compose file is not valid:\n\n${tail(config.output)}`);
    }
    const service = spec.service ?? DEFAULT_SERVICE;
    if (!services.includes(service)) {
      throw new Error(
        `The app's compose file has no "${service}" service to serve the app (it has ${services.join(', ')}). Name that service "${DEFAULT_SERVICE}", or set "service" in pixel-atelier.json.`,
      );
    }
    const overrideDir = await mkdtemp(join(tmpdir(), 'pa-compose-'));
    try {
      const override = join(overrideDir, 'pixel-atelier.override.yaml');
      await writeFile(
        override,
        composeOverride({
          services,
          service,
          name: spec.name,
          hostPort: spec.hostPort,
          containerPort: spec.containerPort,
          envKeys: Object.keys(env),
          labels: { [LABEL]: 'app', ...spec.labels },
          restart: spec.restart,
        }),
      );
      const files = [...project, '--file', composeFile, '--file', override];
      const built = await this.docker([...files, 'build'], { env, timeoutMs: BUILD_TIMEOUT_MS });
      if (!built.ok) {
        throw new Error(`Building the app's compose services failed:\n\n${tail(built.output)}`);
      }
      // A container of the same name from before the app had compose.yaml.
      await this.docker(['rm', '--force', spec.name]);
      const started = await this.docker([...files, 'up', '--detach', '--remove-orphans'], {
        env,
        timeoutMs: BUILD_TIMEOUT_MS,
      });
      if (!started.ok) {
        throw new Error(`Starting the app's compose services failed: ${tail(started.output)}`);
      }
    } finally {
      await rm(overrideDir, { recursive: true, force: true });
    }
    // Images this build replaced are now untagged; nothing else uses them.
    await this.docker([
      'image',
      'prune',
      '--force',
      '--filter',
      `label=com.docker.compose.project=${spec.name}`,
    ]);
  }

  /** Stop a compose project and remove its images; no error if there is none. */
  private async composeDown(name: string, opts: { keepData: boolean }): Promise<void> {
    await this.docker(
      [
        'compose',
        '--project-name',
        name,
        'down',
        '--remove-orphans',
        '--rmi',
        'local',
        ...(opts.keepData ? [] : ['--volumes']),
      ],
      { cwd: NEUTRAL_DIR },
    );
  }

  /**
   * The containers, images and a compose app's volumes: a preview is never run again, and a
   * deployed app is removed only with its project. Redeploys keep the volumes, as `start`
   * never removes them.
   */
  async remove(name: string): Promise<void> {
    await this.composeDown(name, { keepData: false });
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

  /** A compose app's logs cover every service, so a failing database shows too. */
  async logs(name: string, lines: number): Promise<string> {
    const inspected = await this.docker([
      'inspect',
      '--format',
      '{{index .Config.Labels "com.docker.compose.project"}}',
      name,
    ]);
    const project = inspected.ok ? inspected.output : '';
    const r = project
      ? await this.docker(
          ['compose', '--project-name', project, 'logs', '--no-color', '--tail', String(lines)],
          { cwd: NEUTRAL_DIR },
        )
      : await this.docker(['logs', '--tail', String(lines), name]);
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

import { relative, isAbsolute, join } from 'node:path';
import { PassThrough } from 'node:stream';

import type { Launcher, ProcessResult, ProcessSpec } from '@pixel-atelier/runtime';
import Docker from 'dockerode';

import type { ContainerManager, ContainerSpec } from './containers.js';

export type DockerSandboxOptions = {
  image: string;
  /** Workspaces as the orchestrator sees them (e.g. /data/workspaces in its container). */
  workspacesDir: string;
  /** The same directory as the Docker host sees it (bind mount source). */
  workspacesHostDir: string;
  /** Other data dirs that may be mounted (deployed app checkouts). */
  appsDir: string;
  appsHostDir: string;
  /** Network for agents and commands: internet egress for Claude, registries, nothing else. */
  agentNetwork: string;
  /** Network shared by previews, apps and the QA agent that tests them. */
  appsNetwork: string;
  /** Runner user (non-root, NFR-007). */
  user: string;
  memoryBytes: number;
  nanoCpus: number;
};

const LABEL = 'pixel-atelier.managed';

/** Map an orchestrator path to the host path Docker needs for a bind mount. */
export function hostPath(opts: DockerSandboxOptions, dir: string): string {
  for (const [inner, outer] of [
    [opts.workspacesDir, opts.workspacesHostDir],
    [opts.appsDir, opts.appsHostDir],
  ] as const) {
    const rel = relative(inner, dir);
    if (!rel.startsWith('..') && !isAbsolute(rel)) return join(outer, rel);
  }
  throw new Error(`refusing to mount ${dir}: not under the workspaces or apps directory`);
}

function hardening(opts: DockerSandboxOptions) {
  return {
    CapDrop: ['ALL'],
    SecurityOpt: ['no-new-privileges'],
    PidsLimit: 2048,
    Memory: opts.memoryBytes,
    NanoCpus: opts.nanoCpus,
  };
}

/**
 * Runs each process in a fresh runner container: non-root, all capabilities dropped, no Docker
 * socket, only the run's workspace mounted (NFR-007).
 */
export class DockerLauncher implements Launcher {
  readonly kind = 'docker' as const;

  constructor(
    private readonly docker: Docker,
    private readonly opts: DockerSandboxOptions,
  ) {}

  async launch(
    spec: ProcessSpec,
    onStdoutLine: (line: string) => void,
    onStderr: (chunk: string) => void,
  ): Promise<ProcessResult> {
    const network =
      spec.network === 'none'
        ? 'none'
        : spec.network === 'apps'
          ? this.opts.appsNetwork
          : this.opts.agentNetwork;
    const container = await this.docker.createContainer({
      Image: this.opts.image,
      Cmd: spec.cmd,
      Env: Object.entries(spec.env).map(([k, v]) => `${k}=${v}`),
      WorkingDir: '/workspace',
      User: this.opts.user,
      OpenStdin: true,
      StdinOnce: true,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      Tty: false,
      Labels: { [LABEL]: 'runner', ...spec.labels },
      HostConfig: {
        Binds: [`${hostPath(this.opts, spec.workspaceDir)}:/workspace`],
        NetworkMode: network,
        ...hardening(this.opts),
      },
    });

    let timedOut = false;
    let aborted = false;
    const kill = () => {
      void container.kill().catch(() => undefined);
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
    spec.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const stream = await container.attach({
        stream: true,
        stdin: true,
        stdout: true,
        stderr: true,
        hijack: true,
      });
      const out = new PassThrough();
      const err = new PassThrough();
      this.docker.modem.demuxStream(stream, out, err);
      let buffer = '';
      out.setEncoding('utf8');
      out.on('data', (chunk: string) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) >= 0) {
          onStdoutLine(buffer.slice(0, idx));
          buffer = buffer.slice(idx + 1);
        }
      });
      err.setEncoding('utf8');
      err.on('data', onStderr);

      await container.start();
      if (spec.signal?.aborted) onAbort();
      stream.end(spec.stdin ?? '');
      const result = (await container.wait()) as { StatusCode: number };
      if (buffer) onStdoutLine(buffer);
      return { exitCode: result.StatusCode, timedOut, aborted };
    } finally {
      if (timer) clearTimeout(timer);
      spec.signal?.removeEventListener('abort', onAbort);
      await container.remove({ force: true }).catch(() => undefined);
    }
  }

  /** Remove runner containers left behind by a crashed orchestrator. */
  async cleanupOrphans(): Promise<number> {
    const list = await this.docker.listContainers({
      all: true,
      filters: { label: [`${LABEL}=runner`] },
    });
    for (const c of list) {
      await this.docker
        .getContainer(c.Id)
        .remove({ force: true })
        .catch(() => undefined);
    }
    return list.length;
  }

  /** Create the agent and app bridge networks if they are missing. */
  async ensureNetworks(): Promise<void> {
    const existing = new Set((await this.docker.listNetworks()).map((n) => n.Name));
    for (const name of [this.opts.agentNetwork, this.opts.appsNetwork]) {
      if (existing.has(name)) continue;
      await this.docker.createNetwork({
        Name: name,
        Driver: 'bridge',
        Labels: { [LABEL]: 'network' },
      });
    }
  }
}

/** Previews and deployed apps as Docker containers. */
export class DockerContainers implements ContainerManager {
  readonly kind = 'docker' as const;

  constructor(
    private readonly docker: Docker,
    private readonly opts: DockerSandboxOptions,
  ) {}

  async start(spec: ContainerSpec): Promise<void> {
    await this.remove(spec.name);
    const port = `${String(spec.containerPort)}/tcp`;
    const container = await this.docker.createContainer({
      name: spec.name,
      Image: this.opts.image,
      Cmd: ['sh', '-c', spec.command],
      Env: Object.entries({ ...spec.env, PORT: String(spec.containerPort) }).map(
        ([k, v]) => `${k}=${v}`,
      ),
      WorkingDir: '/workspace',
      User: this.opts.user,
      ExposedPorts: { [port]: {} },
      Labels: { [LABEL]: 'app', ...spec.labels },
      HostConfig: {
        Binds: [`${hostPath(this.opts, spec.dir)}:/workspace`],
        NetworkMode: this.opts.appsNetwork,
        PortBindings: { [port]: [{ HostPort: String(spec.hostPort) }] },
        RestartPolicy: spec.restart ? { Name: 'unless-stopped' } : { Name: 'no' },
        ...hardening(this.opts),
      },
    });
    await container.start();
  }

  async remove(name: string): Promise<void> {
    await this.docker
      .getContainer(name)
      .remove({ force: true })
      .catch(() => undefined);
  }

  async isRunning(name: string): Promise<boolean> {
    try {
      const info = await this.docker.getContainer(name).inspect();
      return info.State.Running;
    } catch {
      return false;
    }
  }

  /** Probe from inside the app container, so the orchestrator never joins the apps network. */
  async probe(
    name: string,
    containerPort: number,
    _hostPort: number,
    path: string,
  ): Promise<boolean> {
    try {
      const url = `http://127.0.0.1:${String(containerPort)}${path}`;
      const exec = await this.docker.getContainer(name).exec({
        Cmd: [
          'node',
          '-e',
          `fetch(${JSON.stringify(url)},{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.status<400?0:1)).catch(()=>process.exit(1))`,
        ],
        AttachStdout: false,
        AttachStderr: false,
      });
      await exec.start({ Detach: true });
      // Without an attached stream, start() returns at once: wait for the check to finish.
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        const info = await exec.inspect();
        if (!info.Running) return info.ExitCode === 0;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    } catch {
      return false;
    }
  }

  async logs(name: string, tail: number): Promise<string> {
    try {
      const buf = await this.docker.getContainer(name).logs({ stdout: true, stderr: true, tail });
      // Strip the 8-byte multiplex headers.
      const out: string[] = [];
      let i = 0;
      while (i + 8 <= buf.length) {
        const size = buf.readUInt32BE(i + 4);
        out.push(buf.subarray(i + 8, i + 8 + size).toString('utf8'));
        i += 8 + size;
      }
      return out.join('');
    } catch {
      return '';
    }
  }

  async list(label: string, value: string): Promise<string[]> {
    const list = await this.docker.listContainers({
      all: true,
      filters: { label: [`${label}=${value}`] },
    });
    return list.flatMap((c) => c.Names.map((n) => n.replace(/^\//, '')));
  }
}

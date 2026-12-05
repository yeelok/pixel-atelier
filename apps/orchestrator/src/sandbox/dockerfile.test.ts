import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { waitHealthy, type ContainerSpec } from './containers.js';
import { DockerfileContainers, imageName, type DockerRun } from './dockerfile.js';

const spec: ContainerSpec = {
  name: 'pa-preview-01abc',
  dir: '/work/01abc',
  command: 'npm start',
  env: { NODE_ENV: 'production', API_KEY: 's3cret' },
  hostPort: 41001,
  containerPort: 3000,
  restart: false,
  labels: { 'pixel-atelier.kind': 'preview', 'pixel-atelier.run': '01ABC' },
};

function fakeDocker(fail: string[] = []) {
  const calls: { args: string[]; env?: Record<string, string> }[] = [];
  const run: DockerRun = (args, opts) => {
    calls.push({ args, ...(opts?.env && { env: opts.env }) });
    const ok = !fail.includes(args[0] ?? '');
    return Promise.resolve({ ok, output: ok ? '' : 'step 3/5: npm ci exited 1' });
  };
  return { calls, run };
}

describe('DockerfileContainers', () => {
  it("builds the app's own image and runs it with its settings and port", async () => {
    const docker = fakeDocker();
    await new DockerfileContainers(docker.run).start(spec);
    const [build, rmOld, start, prune] = docker.calls;
    // The new image stays: only the old container goes before the new one starts.
    expect(build?.args).toEqual([
      'build',
      '--progress=plain',
      '--label',
      'pixel-atelier=app',
      '--tag',
      'pixel-atelier/pa-preview-01abc:latest',
      '/work/01abc',
    ]);
    expect(rmOld?.args).toEqual(['rm', '--force', 'pa-preview-01abc']);
    expect(start?.args).toEqual([
      'run',
      '--detach',
      '--name',
      'pa-preview-01abc',
      '--env',
      'NODE_ENV',
      '--env',
      'API_KEY',
      '--env',
      'PORT',
      '--label',
      'pixel-atelier=app',
      '--label',
      'pixel-atelier.kind=preview',
      '--label',
      'pixel-atelier.run=01ABC',
      '--publish',
      '41001:3000',
      '--restart',
      'no',
      'pixel-atelier/pa-preview-01abc:latest',
    ]);
    // Secret values reach docker through its environment, never its arguments.
    expect(start?.args.join(' ')).not.toContain('s3cret');
    expect(start?.env).toEqual({ NODE_ENV: 'production', API_KEY: 's3cret', PORT: '3000' });
    expect(prune?.args).toEqual([
      'image',
      'prune',
      '--force',
      '--filter',
      'label=pixel-atelier=app',
    ]);
  });

  it('removes the container and its image', async () => {
    const docker = fakeDocker();
    await new DockerfileContainers(docker.run).remove('pa-preview-01abc');
    expect(docker.calls.map((c) => c.args)).toEqual([
      ['rm', '--force', 'pa-preview-01abc'],
      ['image', 'rm', '--force', 'pixel-atelier/pa-preview-01abc:latest'],
    ]);
  });

  it('keeps a deployed app running across restarts', async () => {
    const docker = fakeDocker();
    await new DockerfileContainers(docker.run).start({ ...spec, restart: true });
    expect(docker.calls[2]?.args).toContain('unless-stopped');
  });

  it('fails with the build output when the Dockerfile does not build', async () => {
    const docker = fakeDocker(['build']);
    await expect(new DockerfileContainers(docker.run).start(spec)).rejects.toThrow(
      "Building the app's Dockerfile failed:\n\nstep 3/5: npm ci exited 1",
    );
    expect(docker.calls).toHaveLength(1);
  });

  it('reads state from docker', async () => {
    const run: DockerRun = (args) =>
      Promise.resolve(
        args[0] === 'inspect'
          ? { ok: true, output: 'true' }
          : { ok: true, output: 'pa-app-a\npa-app-b\n' },
      );
    const c = new DockerfileContainers(run);
    expect(await c.isRunning('pa-app-a')).toBe(true);
    expect(await c.list('pixel-atelier.kind', 'app')).toEqual(['pa-app-a', 'pa-app-b']);
    const missing = new DockerfileContainers(() =>
      Promise.resolve({ ok: false, output: 'No such object' }),
    );
    expect(await missing.isRunning('gone')).toBe(false);
    expect(await missing.list('pixel-atelier.kind', 'app')).toEqual([]);
  });
});

/** Against the real Docker daemon: opt in with PA_DOCKER_TESTS=1 (kept out of `pnpm check`). */
describe.runIf(process.env.PA_DOCKER_TESTS === '1')('DockerfileContainers with Docker', () => {
  it('builds, serves, reports and removes an app', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-dockerfile-'));
    const name = `pa-test-${String(process.pid)}`;
    const c = new DockerfileContainers();
    try {
      await writeFile(
        join(dir, 'server.js'),
        "require('http').createServer((q, s) => s.end('hello ' + process.env.GREETING)).listen(process.env.PORT, '0.0.0.0');\n",
      );
      await writeFile(
        join(dir, 'Dockerfile'),
        'FROM node:22-alpine\nWORKDIR /app\nCOPY server.js .\nCMD ["node", "server.js"]\n',
      );
      const hostPort = 41_900 + (process.pid % 90);
      await c.start({ ...spec, name, dir, hostPort, env: { GREETING: 'from docker' } });
      const health = await waitHealthy(
        c,
        { name, containerPort: 3000, hostPort, path: '/' },
        { timeoutMs: 30_000, intervalMs: 500 },
      );
      expect(health).toEqual({ ok: true, reason: 'healthy' });
      const body = await (await fetch(`http://127.0.0.1:${String(hostPort)}/`)).text();
      expect(body).toBe('hello from docker');
      expect(await c.list('pixel-atelier.run', '01ABC')).toContain(name);
    } finally {
      await c.remove(name);
      await rm(dir, { recursive: true, force: true });
    }
    expect(await c.isRunning(name)).toBe(false);
    const images = await new Promise<string>((resolve) => {
      execFile('docker', ['images', '--quiet', imageName(name)], (_e, out) => {
        resolve(out.trim());
      });
    });
    expect(images).toBe('');
  }, 180_000);
});

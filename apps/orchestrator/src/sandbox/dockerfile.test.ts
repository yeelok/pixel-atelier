import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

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

type Call = { args: string[]; env?: Record<string, string>; cwd?: string };

function fakeDocker(fail: string[] = []) {
  const calls: Call[] = [];
  const run: DockerRun = (args, opts) => {
    calls.push({ args, ...(opts?.env && { env: opts.env }), ...(opts?.cwd && { cwd: opts.cwd }) });
    const ok = !fail.includes(args[0] ?? '');
    return Promise.resolve({ ok, output: ok ? '' : 'step 3/5: npm ci exited 1' });
  };
  return { calls, run };
}

const composeDown = (name: string, ...extra: string[]) => [
  'compose',
  '--project-name',
  name,
  'down',
  '--remove-orphans',
  '--rmi',
  'local',
  ...extra,
];

describe('DockerfileContainers', () => {
  it("builds the app's own image and runs it with its settings and port", async () => {
    const docker = fakeDocker();
    await new DockerfileContainers(docker.run).start(spec);
    const [build, downOld, rmOld, start, prune] = docker.calls;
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
    // A compose project left from before the app dropped compose.yaml goes, keeping its data.
    expect(downOld?.args).toEqual(composeDown('pa-preview-01abc'));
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
      composeDown('pa-preview-01abc', '--volumes'),
      ['rm', '--force', 'pa-preview-01abc'],
      ['image', 'rm', '--force', 'pixel-atelier/pa-preview-01abc:latest'],
    ]);
  });

  it('keeps a deployed app running across restarts', async () => {
    const docker = fakeDocker();
    await new DockerfileContainers(docker.run).start({ ...spec, restart: true });
    expect(docker.calls[3]?.args).toContain('unless-stopped');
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

/** A fake docker CLI for compose apps: lists services and keeps the override it was given. */
function fakeCompose(o: { services?: string[]; fail?: string } = {}) {
  const calls: Call[] = [];
  const overrides: string[] = [];
  const run: DockerRun = async (args, opts) => {
    calls.push({ args, ...(opts?.env && { env: opts.env }), ...(opts?.cwd && { cwd: opts.cwd }) });
    const step = args.find((a) => ['config', 'build', 'up'].includes(a));
    if (step && step === o.fail) return { ok: false, output: `${step}: it broke` };
    if (step === 'config') {
      // Warnings come in the same output as the names.
      const warning = 'time="…" level=warning msg="the attribute `version` is obsolete"';
      return { ok: true, output: [warning, ...(o.services ?? ['app', 'db'])].join('\n') };
    }
    if (step === 'up') {
      const files = args.flatMap((a, i) => (args[i - 1] === '--file' ? [a] : []));
      overrides.push(await readFile(files[1] ?? '', 'utf8'));
    }
    return { ok: true, output: '' };
  };
  return { calls, overrides, run };
}

describe('DockerfileContainers with compose.yaml', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pa-compose-unit-'));
    await writeFile(join(dir, 'compose.yaml'), 'services: {}\n');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('runs the app as a compose project named after the container', async () => {
    const docker = fakeCompose();
    await new DockerfileContainers(docker.run).start({ ...spec, dir });
    const project = ['compose', '--project-directory', dir, '--project-name', 'pa-preview-01abc'];
    const file = join(dir, 'compose.yaml');
    const [config, build, rmOld, up, prune] = docker.calls;
    expect(config?.args).toEqual([...project, '--file', file, 'config', '--services']);
    expect(build?.args.slice(0, 8)).toEqual([...project, '--file', file, '--file']);
    expect(build?.args.slice(9)).toEqual(['build']);
    // Built before the old container goes, so a broken build leaves it running.
    expect(rmOld?.args).toEqual(['rm', '--force', 'pa-preview-01abc']);
    expect(up?.args.slice(9)).toEqual(['up', '--detach', '--remove-orphans']);
    expect(prune?.args).toEqual([
      'image',
      'prune',
      '--force',
      '--filter',
      'label=com.docker.compose.project=pa-preview-01abc',
    ]);
    // Settings and PORT reach compose through its environment, for the app and interpolation.
    const env = { NODE_ENV: 'production', API_KEY: 's3cret', PORT: '3000' };
    for (const c of [config, build, up]) expect(c?.env).toEqual(env);
    expect(docker.calls.map((c) => c.args.join(' ')).join('\n')).not.toContain('s3cret');
    expect(docker.overrides).toEqual([
      [
        'services:',
        '  "app":',
        '    container_name: "pa-preview-01abc"',
        '    ports: !override',
        '      - "41001:3000"',
        '    environment:',
        '      - "NODE_ENV"',
        '      - "API_KEY"',
        '      - "PORT"',
        '    labels:',
        '      "pixel-atelier": "app"',
        '      "pixel-atelier.kind": "preview"',
        '      "pixel-atelier.run": "01ABC"',
        '    restart: "no"',
        '  "db":',
        '    container_name: !reset null',
        '    ports: !reset []',
        '    labels:',
        '      "pixel-atelier": "app"',
        '    restart: "no"',
        '',
      ].join('\n'),
    ]);
    // The override lived in its own temporary folder, gone once the project is up.
    const overrideDir = dirname(up?.args[8] ?? '');
    await expect(readFile(join(overrideDir, 'pixel-atelier.override.yaml'))).rejects.toThrow();
  });

  it('serves from the service the manifest names, and restarts a deployed app', async () => {
    const docker = fakeCompose({ services: ['web', 'db'] });
    await new DockerfileContainers(docker.run).start({
      ...spec,
      dir,
      service: 'web',
      restart: true,
    });
    expect(docker.overrides[0]).toContain('  "web":\n    container_name: "pa-preview-01abc"');
    expect(docker.overrides[0]?.match(/restart: "unless-stopped"/g)).toHaveLength(2);
  });

  it('finds the other names docker compose accepts', async () => {
    await rm(join(dir, 'compose.yaml'));
    await writeFile(join(dir, 'docker-compose.yml'), 'services: {}\n');
    const docker = fakeCompose();
    await new DockerfileContainers(docker.run).start({ ...spec, dir });
    expect(docker.calls[0]?.args).toContain(join(dir, 'docker-compose.yml'));
  });

  it('says which service is missing', async () => {
    const docker = fakeCompose({ services: ['web', 'db'] });
    await expect(new DockerfileContainers(docker.run).start({ ...spec, dir })).rejects.toThrow(
      'The app\'s compose file has no "app" service to serve the app (it has web, db). Name that service "app", or set "service" in pixel-atelier.json.',
    );
    expect(docker.calls).toHaveLength(1);
  });

  it('fails with compose output when the file is invalid or does not build', async () => {
    const invalid = fakeCompose({ fail: 'config' });
    await expect(new DockerfileContainers(invalid.run).start({ ...spec, dir })).rejects.toThrow(
      "The app's compose file is not valid:\n\nconfig: it broke",
    );
    const broken = fakeCompose({ fail: 'build' });
    await expect(new DockerfileContainers(broken.run).start({ ...spec, dir })).rejects.toThrow(
      "Building the app's compose services failed:\n\nbuild: it broke",
    );
    // The running app was left alone.
    expect(broken.calls).toHaveLength(2);
  });

  it('removes a compose app with its volumes', async () => {
    const docker = fakeDocker();
    const c = new DockerfileContainers(docker.run);
    await c.remove('pa-app-shop');
    await c.remove('pa-preview-01abc');
    const downs = docker.calls.filter((call) => call.args[0] === 'compose');
    expect(downs.map((call) => call.args)).toEqual([
      composeDown('pa-app-shop', '--volumes'),
      composeDown('pa-preview-01abc', '--volumes'),
    ]);
    // By project name alone, away from any compose file in the orchestrator's folder.
    for (const call of downs) expect(call.cwd).toBe(tmpdir());
  });

  it("shows every service's logs for a compose app", async () => {
    const calls: Call[] = [];
    const run: DockerRun = (args, opts) => {
      calls.push({ args, ...(opts?.cwd && { cwd: opts.cwd }) });
      if (args[0] === 'inspect') {
        return Promise.resolve(
          args[3] === 'pa-app-shop'
            ? { ok: true, output: 'pa-app-shop' }
            : { ok: true, output: '' },
        );
      }
      return Promise.resolve({ ok: true, output: `logs of ${args.join(' ')}` });
    };
    const c = new DockerfileContainers(run);
    expect(await c.logs('pa-app-shop', 50)).toBe(
      'logs of compose --project-name pa-app-shop logs --no-color --tail 50',
    );
    expect(calls[1]?.cwd).toBe(tmpdir());
    expect(await c.logs('pa-app-plain', 50)).toBe('logs of logs --tail 50 pa-app-plain');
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

/** Compose apps against the real Docker daemon: opt in with PA_DOCKER_TESTS=1. */
describe.runIf(process.env.PA_DOCKER_TESTS === '1')('compose apps with Docker', () => {
  const docker = (args: string[]) =>
    new Promise<string>((resolve) => {
      execFile('docker', args, (_e, out) => {
        resolve(out.trim());
      });
    });

  it('runs an app with a database, publishes only its port, and keeps data across deploys', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-compose-'));
    const name = `pa-test-compose-${String(process.pid)}`;
    const hostPort = 41_800 + (process.pid % 90);
    const c = new DockerfileContainers();
    try {
      // The app answers only once it can reach its database by service name.
      await writeFile(
        join(dir, 'server.js'),
        [
          "const net = require('net');",
          "require('http').createServer((q, s) => {",
          "  const db = net.connect(6379, 'db', () => db.write('PING\\r\\n'));",
          "  db.on('data', (d) => { s.end('hello ' + process.env.GREETING + ' db=' + d.toString().trim()); db.end(); });",
          "  db.on('error', (e) => { s.statusCode = 503; s.end(String(e)); });",
          "}).listen(process.env.PORT, '0.0.0.0');",
          '',
        ].join('\n'),
      );
      await writeFile(
        join(dir, 'Dockerfile'),
        'FROM node:22-alpine\nWORKDIR /app\nCOPY server.js .\nCMD ["node", "server.js"]\n',
      );
      // Host ports and a fixed name the factory must override, or a preview and the app clash.
      await writeFile(
        join(dir, 'compose.yaml'),
        [
          'services:',
          '  app:',
          '    build: .',
          '    ports: ["3000:3000"]',
          '    depends_on: [db]',
          '  db:',
          '    image: redis:7-alpine',
          '    container_name: shared-db',
          '    ports: ["6379:6379"]',
          '    volumes: [dbdata:/data]',
          'volumes:',
          '  dbdata:',
          '',
        ].join('\n'),
      );
      const env = { GREETING: 'from compose' };
      const start = (restart: boolean) => c.start({ ...spec, name, dir, hostPort, env, restart });
      await start(false);
      const health = await waitHealthy(
        c,
        { name, containerPort: 3000, hostPort, path: '/' },
        { timeoutMs: 60_000, intervalMs: 500 },
      );
      expect(health).toEqual({ ok: true, reason: 'healthy' });
      const body = await (await fetch(`http://127.0.0.1:${String(hostPort)}/`)).text();
      expect(body).toBe('hello from compose db=+PONG');
      expect(await c.list('pixel-atelier.run', '01ABC')).toEqual([name]);
      const db = await docker([
        'ps',
        '--quiet',
        '--filter',
        `label=com.docker.compose.project=${name}`,
        '--filter',
        'label=com.docker.compose.service=db',
      ]);
      expect(db).not.toBe('');
      expect(await docker(['port', db])).toBe('');
      expect(await c.logs(name, 20)).toContain('Ready to accept connections');

      // A preview's volumes go with it.
      await c.remove(name);
      expect(await c.isRunning(name)).toBe(false);
      expect(await docker(['volume', 'ls', '--quiet', '--filter', `name=${name}_dbdata`])).toBe('');

      // A deployed app keeps its data across a redeploy, and loses it when removed.
      await start(true);
      const redis = async (...cmd: string[]) => {
        const id = await docker([
          'ps',
          '--quiet',
          '--filter',
          `label=com.docker.compose.project=${name}`,
          '--filter',
          'label=com.docker.compose.service=db',
        ]);
        return docker(['exec', id, 'redis-cli', ...cmd]);
      };
      expect(await redis('SET', 'visits', '7')).toBe('OK');
      await start(true);
      expect(await c.isRunning(name)).toBe(true);
      expect(await redis('GET', 'visits')).toBe('7');
      await c.remove(name);
      expect(await docker(['volume', 'ls', '--quiet', '--filter', `name=${name}_dbdata`])).toBe('');
    } finally {
      await c.remove(name);
      await docker(['volume', 'rm', '--force', `${name}_dbdata`]);
      await rm(dir, { recursive: true, force: true });
    }
    expect(
      await docker([
        'ps',
        '--all',
        '--quiet',
        '--filter',
        `label=com.docker.compose.project=${name}`,
      ]),
    ).toBe('');
    expect(
      await docker(['images', '--quiet', '--filter', `label=com.docker.compose.project=${name}`]),
    ).toBe('');
  }, 300_000);
});

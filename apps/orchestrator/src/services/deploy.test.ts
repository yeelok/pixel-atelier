import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ProjectRow } from '../db/store.js';
import { Store } from '../db/store.js';
import { EventBus } from '../events/bus.js';
import { FakeContainers, waitHealthy } from '../sandbox/containers.js';
import { createTestDb } from '../testing/harness.js';
import { appName, DeployService } from './deploy.js';
import { PortAllocator } from './ports.js';

let appsDir: string;
let store: Store;
let containers: FakeContainers;
let deployer: DeployService;

beforeEach(async () => {
  appsDir = await mkdtemp(join(tmpdir(), 'pa-apps-'));
  store = new Store((await createTestDb()).db);
  containers = new FakeContainers();
  deployer = new DeployService({
    store,
    bus: new EventBus(store),
    git: { export: () => Promise.reject(new Error('not used')) },
    ports: new PortAllocator(store, { from: 41000, to: 41999 }, () => Promise.resolve(true)),
    containers,
    secrets: { env: () => Promise.resolve({ API_KEY: 'k' }) },
    appsDir,
    publicHost: 'localhost',
    healthTimeoutMs: 200,
  });
});

afterEach(async () => {
  await rm(appsDir, { recursive: true, force: true });
});

async function deployed(name: string, manifest = true): Promise<ProjectRow> {
  const project = await store.createProject({ name });
  const run = await store.createRun({
    projectId: project.id,
    title: name,
    kind: 'greenfield',
    input: 'x',
  });
  const port = await new PortAllocator(store, { from: 41000, to: 41999 }, () =>
    Promise.resolve(true),
  ).acquire(`app:${project.id}`);
  await store.addDeployment({
    projectId: project.id,
    runId: run.id,
    port,
    url: `http://localhost:${String(port)}`,
    containerName: appName(project.slug),
    status: 'running',
  });
  const dir = join(appsDir, project.slug);
  await mkdir(dir, { recursive: true });
  if (manifest) {
    await writeFile(
      join(dir, 'pixel-atelier.json'),
      JSON.stringify({
        install: 'npm ci',
        test: 'npm test',
        build: 'npm run build',
        start: 'npm start',
        port: 3000,
        healthPath: '/health',
      }),
    );
  }
  return project;
}

describe('DeployService relaunch', () => {
  it('reports a stopped app as down and brings it back on the same port', async () => {
    const project = await deployed('Hello page');
    const before = await deployer.status(project.id);
    expect(before).toMatchObject({ up: false, relaunching: false, error: null });

    const result = await deployer.relaunch(project.id);
    expect(result).toEqual({ ok: true, url: before.url });
    const spec = containers.running.get(appName(project.slug));
    expect(spec?.command).toBe('npm ci && npm run build && npm start');
    expect(spec?.env).toMatchObject({ API_KEY: 'k', NODE_ENV: 'production' });
    expect(before.url).toBe(`http://localhost:${String(spec?.hostPort)}`);
    expect(spec?.labels['pixel-atelier.project']).toBe(project.id);
    expect(await deployer.status(project.id)).toMatchObject({ up: true });
  });

  it('keeps the reason when the app does not come back', async () => {
    const project = await deployed('Broken app');
    containers.healthy = false;
    const result = await deployer.relaunch(project.id);
    expect(result.ok).toBe(false);
    const status = await deployer.status(project.id);
    expect(status.up).toBe(false);
    expect(status.error).toMatch(/did not come back[\s\S]*fake logs/);
  });

  it('fails clearly without a manifest, and for a project never deployed', async () => {
    const project = await deployed('No manifest', false);
    const result = await deployer.relaunch(project.id);
    expect(result.ok).toBe(false);
    expect((await deployer.status(project.id)).error).toMatch(/pixel-atelier\.json/);

    const fresh = await store.createProject({ name: 'Never deployed' });
    await expect(deployer.status(fresh.id)).rejects.toThrow(/no deployed app/);
  });

  it('relaunches only the apps that stopped', async () => {
    const stopped = await deployed('Stopped app');
    const running = await deployed('Running app');
    await deployer.relaunch(running.id);
    const startsBefore = containers.started.length;
    const lines: string[] = [];

    await deployer.relaunchStopped((msg, data) => {
      lines.push(`${msg} ${String(data.project)}`);
    });

    expect(containers.started.length).toBe(startsBefore + 1);
    expect(containers.running.has(appName(stopped.slug))).toBe(true);
    expect(lines).toEqual([`relaunched app ${stopped.slug}`]);
  });

  it('fails clearly when the app cannot start, e.g. another program holds its port', async () => {
    const project = await deployed('Blocked app');
    containers.start = () => Promise.reject(new Error('Port 41000 is in use by another program'));
    const result = await deployer.relaunch(project.id);
    expect(result.ok).toBe(false);
    expect((await deployer.status(project.id)).error).toMatch(/in use by another program/);
  });
});

describe('waitHealthy', () => {
  it("does not take an answer on the port as healthy once the app's own process has exited", async () => {
    const gone = Object.assign(new FakeContainers(), {
      isRunning: () => Promise.resolve(false),
      probe: () => Promise.resolve(true),
    });
    const spec = { name: 'app', containerPort: 3000, hostPort: 41000, path: '/' };
    expect(await waitHealthy(gone, spec, { timeoutMs: 100, intervalMs: 10 })).toEqual({
      ok: false,
      reason: 'the app process exited',
    });
  });
});

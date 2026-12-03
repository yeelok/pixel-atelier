import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { FactoryEvent, RunDetailDto } from '@pixel-atelier/events';
import { LocalLauncher } from '@pixel-atelier/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createFactory } from '../app.js';
import { loadConfig } from '../config.js';
import { FakeContainers } from '../sandbox/containers.js';
import { InMemoryQueue } from '../scheduler/queue.js';
import { createTestDb } from '../testing/harness.js';

/**
 * The whole factory end to end with scripted agents: real git, real shell verification of the
 * generated app, fake containers. No Claude usage.
 */
describe('factory end to end (fake agents)', () => {
  let dir: string;
  let factory: Awaited<ReturnType<typeof createFactory>>;
  let queue: InMemoryQueue;
  let containers: FakeContainers;
  const events: FactoryEvent[] = [];
  const errors: string[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pa-e2e-'));
    const config = loadConfig({
      DATA_DIR: dir,
      SANDBOX: 'local',
      RUNTIME: 'fake',
      FAKE_AGENT_DELAY_MS: '0',
      PREVIEW_HEALTH_TIMEOUT_SEC: '5',
      DEPLOY_HEALTH_TIMEOUT_SEC: '5',
    });
    const { db } = await createTestDb();
    queue = new InMemoryQueue((err) => errors.push(String(err)));
    containers = new FakeContainers();
    factory = await createFactory(
      config,
      (level, msg, extra) => {
        if (level === 'error') errors.push(`${msg} ${JSON.stringify(extra ?? {})}`);
      },
      {
        db,
        queue,
        containers,
        sandbox: new LocalLauncher(['PATH', 'HOME', 'TMPDIR', 'LANG']),
        provider: null,
        checkPortFree: () => Promise.resolve(true),
      },
    );
    factory.bus.subscribe((e) => events.push(e));
    await factory.start({ listen: false, watchdogIntervalMs: 0 });
  });

  afterAll(async () => {
    await factory.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await queue.idle();
      await factory.bus.flush();
    }
  };
  const stageOf = async (id: string) => (await factory.store.getRun(id))?.stage;

  it('takes a greenfield idea through all three gates to a deployed app', async () => {
    const run = await factory.engine.createRun({
      title: 'Greeting app',
      kind: 'greenfield',
      input: 'A web page that says hello.',
    });
    await settle();
    expect(errors).toEqual([]);
    expect(await stageOf(run.id)).toBe('gate_spec');

    await factory.engine.decideGate(run.id, 'spec', { decision: 'approved' });
    await settle();
    expect(await stageOf(run.id)).toBe('gate_design');

    await factory.engine.decideGate(run.id, 'design', { decision: 'approved' });
    await settle();
    expect(errors).toEqual([]);
    expect(await stageOf(run.id)).toBe('gate_release');

    // A preview is up for the release gate.
    const previewName = `pa-preview-${run.id.toLowerCase()}`;
    expect(containers.running.has(previewName)).toBe(true);
    expect(events.some((e) => e.type === 'preview.ready')).toBe(true);

    const testsEvent = events.find((e) => e.type === 'tests.result');
    expect(testsEvent?.data).toMatchObject({ passed: 2, failed: 0 });

    await factory.engine.decideGate(run.id, 'release', { decision: 'approved' });
    await settle();
    expect(errors).toEqual([]);
    expect(await stageOf(run.id)).toBe('done');

    // Preview stopped, app deployed.
    expect(containers.running.has(previewName)).toBe(false);
    const deployments = await factory.store.listDeployments();
    expect(deployments).toHaveLength(1);
    expect(deployments[0]?.status).toBe('running');
    expect(events.some((e) => e.type === 'deploy.succeeded')).toBe(true);

    const kinds = (await factory.store.listArtifacts(run.id)).map((a) => a.kind);
    for (const k of ['spec', 'design', 'plan', 'tests', 'diff', 'review', 'acceptance']) {
      expect(kinds).toContain(k);
    }

    // The work reached the trusted mirror's main branch.
    const mirror = factory.git.mirrorPath(run.projectId);
    const files = execFileSync(
      'git',
      ['--git-dir', mirror, 'ls-tree', '-r', '--name-only', 'main'],
      {
        encoding: 'utf8',
      },
    );
    expect(files).toContain('server.mjs');
    expect(files).toContain('pixel-atelier.json');
    expect(files).not.toContain('.pixel-atelier/');

    // The API serves the run detail.
    const res = await factory.server.inject({ method: 'GET', url: `/api/runs/${run.id}` });
    expect(res.statusCode).toBe(200);
    const detail = res.json<RunDetailDto>();
    expect(detail.gates.map((g) => g.status)).toEqual(['approved', 'approved', 'approved']);
  }, 60_000);

  const approveAll = async (id: string) => {
    for (const gate of ['spec', 'design', 'release'] as const) {
      await settle();
      await factory.engine.decideGate(id, gate, { decision: 'approved' });
    }
    await settle();
  };

  it('changes an app the factory keeps without a repository', async () => {
    const [project] = await factory.store.listProjects();
    if (!project) throw new Error('no project');
    const listed = await factory.server.inject({ url: '/api/projects' });
    expect(listed.json<{ id: string; hasCode: boolean }[]>()).toEqual([
      expect.objectContaining({ id: project.id, hasCode: true }),
    ]);
    const mirror = factory.git.mirrorPath(project.id);
    const before = await factory.git.tip(project.id, 'main');

    const run = await factory.engine.createRun({
      title: 'Wave back',
      kind: 'feature',
      input: 'Wave back at the visitor.',
      projectId: project.id,
    });
    await approveAll(run.id);
    expect(errors).toEqual([]);
    expect(await stageOf(run.id)).toBe('done');
    // Built on the app's own code, and merged back into it.
    expect((await factory.store.getRun(run.id))?.baseCommit).toBe(before);
    const after = await factory.git.tip(project.id, 'main');
    expect(after).not.toBe(before);
    execFileSync('git', ['--git-dir', mirror, 'merge-base', '--is-ancestor', before, after]);
  }, 60_000);

  it('adds a project by name and builds it as a new app', async () => {
    const res = await factory.server.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Recipe box' },
    });
    expect(res.statusCode).toBe(201);
    const project = res.json<{ id: string; hasCode: boolean; repoUrl: string | null }>();
    expect(project).toMatchObject({ hasCode: false, repoUrl: null });
    expect(events.some((e) => e.type === 'project.created' && e.projectId === project.id)).toBe(
      true,
    );

    // A change to an app with no code yet has nothing to work on.
    const early = await factory.engine.createRun({
      title: 'Add search',
      kind: 'feature',
      input: 'Search recipes.',
      projectId: project.id,
    });
    await settle();
    expect(await stageOf(early.id)).toBe('paused');
    await factory.engine.stop(early.id);

    const run = await factory.engine.createRun({
      title: 'Recipe box',
      kind: 'greenfield',
      input: 'A page that lists recipes.',
      projectId: project.id,
    });
    expect(run.projectId).toBe(project.id);
    await approveAll(run.id);
    expect(errors).toEqual([]);
    expect(await stageOf(run.id)).toBe('done');
    const after = (await factory.server.inject({ url: '/api/projects' })).json<
      { id: string; hasCode: boolean }[]
    >();
    expect(after.find((p) => p.id === project.id)?.hasCode).toBe(true);
  }, 60_000);
});

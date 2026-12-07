import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EvidenceReport, type FactoryEvent, type RunDetailDto } from '@pixel-atelier/events';
import { LocalLauncher } from '@pixel-atelier/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createFactory } from '../app.js';
import { loadConfig } from '../config.js';
import { FakeContainers } from '../sandbox/containers.js';
import { InMemoryQueue } from '../scheduler/queue.js';
import { PlaywrightEvidence } from './evidence.js';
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

  // The containers are fake, so a stand-in for the demo app answers QA's browser checks.
  let app: Server;
  beforeAll(async () => {
    app = createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>Demo</title><h1>Hello from PixelAtelier</h1>');
    }).listen(0, '127.0.0.1');
    await new Promise((r) => app.once('listening', r));
    const address = app.address();
    const appUrl = `http://127.0.0.1:${String(typeof address === 'object' && address ? address.port : 0)}`;
    dir = await mkdtemp(join(tmpdir(), 'pa-e2e-'));
    const browser = new PlaywrightEvidence(join(dir, 'evidence'));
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
        evidence: { run: (o) => browser.run({ ...o, baseUrl: appUrl }) },
      },
    );
    factory.bus.subscribe((e) => events.push(e));
    await factory.start({ listen: false, watchdogIntervalMs: 0 });
    // These tests walk the gates by hand; the automatic gates have their own test below.
    await factory.settings.put({ gates: { spec: 'always', design: 'always', release: 'always' } });
  });

  afterAll(async () => {
    app.close();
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
    for (const k of ['spec', 'design', 'plan', 'tests', 'diff', 'review', 'evidence']) {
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

  it('runs a routine app through every gate on its own, with screenshots as evidence', async () => {
    await factory.settings.put({});
    const run = await factory.engine.createRun({
      title: 'Hello again',
      kind: 'greenfield',
      input: 'A web page that says hello.',
    });
    await settle();
    expect(errors).toEqual([]);
    expect(await stageOf(run.id)).toBe('done');
    const decided = events.filter((e) => e.runId === run.id && e.type === 'gate.decided');
    expect(decided.map((e) => (e.type === 'gate.decided' ? e.data.auto : null))).toEqual([
      true,
      true,
      true,
    ]);

    const artifacts = await factory.store.listArtifacts(run.id);
    const evidence = artifacts.filter((a) => a.kind === 'evidence');
    // QA checks the preview once; the release is done when the deployed app answers.
    expect(evidence.map((a) => [a.title, a.stage])).toEqual([['QA evidence', 'review']]);
    const deployments = (await factory.store.listDeployments()).filter((d) => d.runId === run.id);
    expect(deployments.map((d) => d.status)).toEqual(['running']);
    const report = EvidenceReport.parse(JSON.parse(evidence[0]?.content ?? '{}'));
    expect(report.target).toBe('preview');
    expect(report.checks.map((c) => [c.criterion, c.status])).toEqual([
      ['AC-1', 'passed'],
      ['AC-2', 'passed'],
      // Not visible from outside, but the factory's passing test run covers it: no need to ask.
      ['AC-3', 'tested'],
    ]);
    expect(report.checks[2]?.tests).toEqual(['test.mjs']);
    // The browser check has a screenshot, served by the API; the HTTP check shows the response.
    const shot = report.checks[0]?.shots[0]?.file ?? '';
    expect(shot).toMatch(/^preview-ac-1\.png$/);
    const img = await factory.server.inject({ url: `/api/runs/${run.id}/evidence/${shot}` });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.subarray(1, 4).toString()).toBe('PNG');
    expect(report.checks[1]?.steps[0]?.output).toContain('HTTP 200');
    expect(
      (await factory.server.inject({ url: `/api/runs/${run.id}/evidence/..%2Fx.png` })).statusCode,
    ).toBe(404);
  }, 90_000);

  it('asks the owner questions before the spec, with pictures, and goes on with the answers', async () => {
    await factory.settings.put({});
    const run = await factory.engine.createRun({
      title: 'Greeter [questions]',
      kind: 'greenfield',
      input: 'A page that greets visitors.',
    });
    await settle();
    expect(errors).toEqual([]);
    expect(await stageOf(run.id)).toBe('questions');
    const notes = await factory.store.listNotifications({ unreadOnly: false });
    expect(notes.some((n) => n.title === 'The PM has questions: Greeter [questions]')).toBe(true);

    const detail = (
      await factory.server.inject({ url: `/api/runs/${run.id}` })
    ).json<RunDetailDto>();
    const [round] = detail.questions;
    expect(round?.round).toBe(1);
    expect(round?.answers).toBeNull();
    expect(round?.questions.map((q) => [q.id, q.kind, q.visual?.file])).toEqual([
      ['Q1', 'functional', 'r1-q1-who.svg'],
      ['Q2', 'non_functional', 'r1-q2-speed.html'],
    ]);

    // Agent-made pictures: an image that can't run anything, a page sandboxed with no network.
    const svg = await factory.server.inject({ url: `/api/runs/${run.id}/questions/r1-q1-who.svg` });
    expect(svg.statusCode).toBe(200);
    expect(svg.headers['content-type']).toBe('image/svg+xml');
    expect(svg.headers['content-security-policy']).toContain('sandbox');
    expect(svg.headers['x-content-type-options']).toBe('nosniff');
    const page = await factory.server.inject({
      url: `/api/runs/${run.id}/questions/r1-q2-speed.html`,
    });
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['content-security-policy']).toContain('sandbox allow-scripts');
    expect(page.body).toContain('class="bar"');
    expect(
      (await factory.server.inject({ url: `/api/runs/${run.id}/questions/..%2Fx.svg` })).statusCode,
    ).toBe(404);

    const answer = (answers: unknown, notes?: string) =>
      factory.server.inject({
        method: 'POST',
        url: `/api/runs/${run.id}/answers`,
        payload: { answers, notes },
      });
    const missing = await answer([{ id: 'Q1', choices: ['anyone'] }]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json<{ error: string }>().error).toBe('Q2 has no answer');
    expect(
      (
        await answer([
          { id: 'Q1', choices: ['nope'] },
          { id: 'Q2', choices: ['fast'] },
        ])
      ).statusCode,
    ).toBe(400);
    const ok = await answer(
      [
        { id: 'Q1', choices: ['anyone'] },
        { id: 'Q2', choices: [], other: 'Fast on my old phone' },
      ],
      '  Also in Japanese.  ',
    );
    expect(ok.statusCode).toBe(200);
    await settle();
    expect(errors).toEqual([]);
    // The PM wrote the spec with the answers, and the routine run went on to the end.
    expect(await stageOf(run.id)).toBe('done');
    const after = (
      await factory.server.inject({ url: `/api/runs/${run.id}` })
    ).json<RunDetailDto>();
    expect(after.questions[0]?.answers?.[1]).toEqual({
      id: 'Q2',
      choices: [],
      other: 'Fast on my old phone',
    });
    expect(after.questions[0]?.notes).toBe('Also in Japanese.');
    expect(events.some((e) => e.runId === run.id && e.type === 'questions.answered')).toBe(true);
    expect((await answer([{ id: 'Q1', choices: ['anyone'] }])).statusCode).toBe(409);
  }, 90_000);

  it('asks the owner when an agent says a gate needs them', async () => {
    await factory.settings.put({});
    const run = await factory.engine.createRun({
      title: 'Risky thing [ask]',
      kind: 'greenfield',
      input: 'Something the owner should see.',
    });
    await settle();
    expect(await stageOf(run.id)).toBe('gate_spec');
    const detail = (
      await factory.server.inject({ url: `/api/runs/${run.id}` })
    ).json<RunDetailDto>();
    expect(detail.gateChecks.spec).toEqual({
      askOwner: true,
      reasons: ['The title asks for review'],
    });
    const notes = await factory.store.listNotifications({ unreadOnly: false });
    expect(notes.some((n) => n.title === 'Spec needs you: The title asks for review')).toBe(true);
    await factory.engine.stop(run.id);
  }, 60_000);
});

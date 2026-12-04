import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { FakeContainers } from '../sandbox/containers.js';
import { ProjectService } from '../services/projects.js';
import { SettingsService } from '../services/settings.js';
import { createHarness } from '../testing/harness.js';
import { buildServer } from './server.js';

type Harness = Awaited<ReturnType<typeof createHarness>>;
let h: Harness | undefined;
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  await h?.close();
  app = undefined;
  h = undefined;
});

type ServerDeps = Parameters<typeof buildServer>[0];

async function setup(extra: (h: Harness) => Partial<ServerDeps> = () => ({})) {
  h = await createHarness();
  app = buildServer({
    ...extra(h),
    store: h.store,
    engine: h.engine,
    bus: h.bus,
    roster: h.roster,
    usage: h.usage,
    queue: h.queue,
    runtimeMode: 'fake',
    concurrency: 1,
    publicHost: '192.168.1.50',
    heartbeatMs: 50,
  });
  await app.ready();
  return { h, app };
}

describe('REST API', () => {
  it('creates a run and reports it', async () => {
    const { h, app } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/runs',
      payload: { title: 'Todo app', kind: 'greenfield', input: 'A todo list' },
    });
    expect(res.statusCode).toBe(201);
    const run = res.json<{ id: string; stage: string }>();
    expect(run.stage).toBe('spec');
    await h.settle();

    const detail = await app.inject({ url: `/api/runs/${run.id}` });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<{
      stage: string;
      gates: { gate: string; status: string }[];
      project: { name: string };
    }>();
    expect(body.stage).toBe('gate_spec');
    expect(body.gates).toEqual([expect.objectContaining({ gate: 'spec', status: 'open' })]);
    expect(body.project.name).toBe('Todo app');

    const list = await app.inject({ url: '/api/runs?active=1' });
    expect(list.json<unknown[]>()).toHaveLength(1);
  });

  it('validates requests', async () => {
    const { app } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/runs',
      payload: { title: 'Fix', kind: 'feature', input: 'x' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toBe('invalid request');
  });

  it('approves gates and rejects invalid decisions with 409', async () => {
    const { h, app } = await setup();
    const run = (
      await app.inject({
        method: 'POST',
        url: '/api/runs',
        payload: { title: 'Todo', kind: 'greenfield', input: 'x' },
      })
    ).json<{ id: string }>();
    await h.settle();
    const wrong = await app.inject({
      method: 'POST',
      url: `/api/runs/${run.id}/gates/design`,
      payload: { decision: 'approved' },
    });
    expect(wrong.statusCode).toBe(409);
    const ok = await app.inject({
      method: 'POST',
      url: `/api/runs/${run.id}/gates/spec`,
      payload: { decision: 'rejected', comment: 'More detail', comments: [] },
    });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/runs/nope' })).statusCode).toBe(404);
  });

  it('lists notifications and marks them read', async () => {
    const { h, app } = await setup();
    await h.engine.createRun({ title: 'Todo', kind: 'greenfield', input: 'x' });
    await h.settle();
    const unread = (await app.inject({ url: '/api/notifications?unread=1' })).json<
      { id: string }[]
    >();
    expect(unread).toHaveLength(1);
    await app.inject({ method: 'POST', url: '/api/notifications/read', payload: { ids: 'all' } });
    expect(
      (await app.inject({ url: '/api/notifications?unread=1' })).json<unknown[]>(),
    ).toHaveLength(0);
  });

  it('clears the inbox, and clears finished runs from the list without deleting them', async () => {
    const { h, app } = await setup();
    const going = await h.engine.createRun({
      title: 'Still going',
      kind: 'greenfield',
      input: 'x',
    });
    const done = await h.engine.createRun({ title: 'Finished', kind: 'greenfield', input: 'x' });
    await h.settle();
    await h.store.updateRun(done.id, { stage: 'done' });

    const del = await app.inject({ method: 'DELETE', url: '/api/notifications' });
    expect(del.statusCode).toBe(204);
    expect((await app.inject({ url: '/api/notifications' })).json<unknown[]>()).toHaveLength(0);

    const res = await app.inject({ method: 'POST', url: '/api/runs/clear' });
    expect(res.json()).toEqual({ cleared: 1 });
    const runs = (await app.inject({ url: '/api/runs' })).json<
      { id: string; clearedAt: string | null }[]
    >();
    expect(runs.find((r) => r.id === done.id)?.clearedAt).toEqual(expect.any(String));
    expect(runs.find((r) => r.id === going.id)?.clearedAt).toBeNull();
    expect((await app.inject({ url: `/api/runs/${done.id}` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/runs/clear' })).json()).toEqual({
      cleared: 0,
    });
  });

  it('adds projects, refusing a repository that is already a project', async () => {
    const { app } = await setup();
    const add = (payload: object) => app.inject({ method: 'POST', url: '/api/projects', payload });
    const a = await add({ name: 'Recipe box' });
    expect(a.statusCode).toBe(201);
    expect(a.json()).toMatchObject({ name: 'Recipe box', repoUrl: null, hasCode: false });
    const b = await add({ name: 'Shop', repoUrl: 'git@github.com:me/shop.git' });
    expect(b.json()).toMatchObject({ repoUrl: 'git@github.com:me/shop.git', hasCode: true });
    expect((await add({ name: 'Shop 2', repoUrl: 'git@github.com:me/shop.git' })).statusCode).toBe(
      409,
    );
    expect((await add({ name: 'Bad', repoUrl: 'not a url' })).statusCode).toBe(400);
    expect((await add({ name: ' ' })).statusCode).toBe(400);
    const list = (await app.inject({ url: '/api/projects' })).json<{ name: string }[]>();
    expect(list.map((p) => p.name)).toEqual(['Recipe box', 'Shop']);
  });

  it('keeps settings, with defaults and validation', async () => {
    const { app } = await setup((h) => ({ settings: new SettingsService(h.store) }));
    const get = await app.inject({ url: '/api/settings' });
    expect(get.json()).toEqual({
      models: {},
      gates: { spec: 'auto', design: 'auto', release: 'auto' },
      rules: { noComments: true },
    });
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/settings', payload });
    const saved = await put({
      models: { build: 'sonnet', qa: 'haiku' },
      gates: { release: 'always' },
    });
    expect(saved.json()).toMatchObject({
      models: { build: 'sonnet', qa: 'haiku' },
      gates: { spec: 'auto', release: 'always' },
      rules: { noComments: true },
    });
    expect((await app.inject({ url: '/api/settings' })).json()).toMatchObject({
      gates: { release: 'always' },
    });
    expect((await put({ models: { build: 'rm -rf /' } })).statusCode).toBe(400);
    expect((await put({ gates: { spec: 'never' } })).statusCode).toBe(400);
    expect((await put({ models: { deploy: 'opus' } })).statusCode).toBe(400);
  });

  it('deletes a project with its runs and files, but not while a run is going', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pa-delete-'));
    try {
      const { h, app: server } = await setup((h) => ({
        projects: new ProjectService({
          store: h.store,
          bus: h.bus,
          git: { mirrorPath: (id) => join(dir, 'mirrors', id) },
          containers: new FakeContainers(),
          workspacesDir: join(dir, 'workspaces'),
          appsDir: join(dir, 'apps'),
          evidenceDir: join(dir, 'evidence'),
        }),
      }));
      const run = await h.engine.createRun({ title: 'Doomed', kind: 'greenfield', input: 'x' });
      await h.settle();
      for (const sub of ['workspaces', 'evidence'])
        await mkdir(join(dir, sub, run.id), { recursive: true });
      await mkdir(join(dir, 'mirrors', run.projectId), { recursive: true });

      const del = () => server.inject({ method: 'DELETE', url: `/api/projects/${run.projectId}` });
      const busy = await del();
      expect(busy.statusCode).toBe(409);
      expect(busy.json<{ error: string }>().error).toContain('Doomed');

      await h.engine.stop(run.id);
      await h.settle();
      expect((await del()).statusCode).toBe(204);
      expect(await h.store.getProject(run.projectId)).toBeUndefined();
      expect(await h.store.getRun(run.id)).toBeUndefined();
      expect((await server.inject({ url: `/api/runs/${run.id}` })).statusCode).toBe(404);
      for (const sub of ['workspaces', 'evidence', 'mirrors']) {
        expect(await readdir(join(dir, sub))).toEqual([]);
      }
      expect(h.events.at(-1)).toMatchObject({ type: 'project.deleted', data: { name: 'Doomed' } });
      expect((await del()).statusCode).toBe(404);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reports a deployed app and relaunches it, but not during a deploy', async () => {
    let up = false;
    let relaunches = 0;
    const { h, app } = await setup(() => ({
      apps: {
        status: () =>
          Promise.resolve({ url: 'http://localhost:41287', up, relaunching: false, error: null }),
        relaunch: () => {
          relaunches++;
          up = true;
          return Promise.resolve({ ok: true as const, url: 'http://localhost:41287' });
        },
      },
    }));
    const project = await h.store.createProject({ name: 'Hello page' });

    const status = await app.inject({ url: `/api/projects/${project.id}/app` });
    expect(status.json()).toMatchObject({ up: false, url: 'http://localhost:41287' });

    const res = await app.inject({
      method: 'POST',
      url: `/api/projects/${project.id}/app/relaunch`,
    });
    expect(res.statusCode).toBe(202);
    expect(relaunches).toBe(1);

    const run = await h.store.createRun({
      projectId: project.id,
      title: 'Add a footer',
      kind: 'feature',
      input: 'x',
    });
    await h.store.updateRun(run.id, { stage: 'deploy' });
    const busy = await app.inject({
      method: 'POST',
      url: `/api/projects/${project.id}/app/relaunch`,
    });
    expect(busy.statusCode).toBe(409);
    expect(busy.json<{ error: string }>().error).toMatch(/Add a footer/);
    expect(relaunches).toBe(1);
  });

  it('reports the roster and usage', async () => {
    const { app } = await setup();
    const agents = (await app.inject({ url: '/api/agents' })).json<{ id: string }[]>();
    expect(agents.map((a) => a.id)).toEqual([
      'pm',
      'architect',
      'engineer',
      'qa',
      'reviewer',
      'devops',
    ]);
    const usage = (await app.inject({ url: '/api/usage' })).json<{
      runtime: string;
      limitHit: boolean;
    }>();
    expect(usage).toMatchObject({ runtime: 'fake', limitHit: false, concurrency: 1 });
  });
});

describe('SSE event stream', () => {
  it('closes promptly while a live stream is open', async () => {
    const { app } = await setup();
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const res = await fetch(`${address}/api/events`);
    expect(res.status).toBe(200);
    const started = Date.now();
    await app.close();
    expect(Date.now() - started).toBeLessThan(2000);
    await res.body?.cancel().catch(() => undefined);
  });

  it('replays after Last-Event-ID, then streams live events', async () => {
    const { h, app } = await setup();
    const first = await h.engine.createRun({ title: 'One', kind: 'greenfield', input: 'x' });
    await h.settle();
    const afterId = h.events[0]?.id ?? '';
    expect(afterId).not.toBe('');

    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const ac = new AbortController();
    const res = await fetch(`${address}/api/events`, {
      headers: { 'last-event-id': afterId },
      signal: ac.signal,
    });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body?.getReader();
    if (!reader) throw new Error('no body');

    const ids: string[] = [];
    const decoder = new TextDecoder();
    let text = '';
    const expected = h.events.length - 1;
    // Create a second run while connected; its events must arrive live.
    let created = false;
    while (ids.length < expected + 3) {
      const chunk: { value?: Uint8Array; done: boolean } = await reader.read();
      const { value, done } = chunk;
      if (done) break;
      text += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = text.indexOf('\n\n')) >= 0) {
        const frame = text.slice(0, idx);
        text = text.slice(idx + 2);
        const id = /^id: (.+)$/m.exec(frame)?.[1];
        if (id) ids.push(id);
      }
      if (!created && ids.length >= expected) {
        created = true;
        await h.engine.createRun({ title: 'Two', kind: 'greenfield', input: 'y' });
      }
    }
    ac.abort();
    expect(ids[0]).toBe(h.events[1]?.id);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(first.id).toBeTruthy();
  });
});

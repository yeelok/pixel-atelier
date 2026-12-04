import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LocalContainers } from './local.js';

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function until(fn: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function freePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address() as { port: number };
  await new Promise((r) => srv.close(r));
  return port;
}

/** A one-line web server that answers with `text`. */
const server = (text: string) =>
  `exec node -e "require('http').createServer((q,s)=>s.end('${text}')).listen(process.env.PORT)"`;

async function answer(port: number): Promise<string | null> {
  try {
    return await (await fetch(`http://127.0.0.1:${String(port)}/`)).text();
  } catch {
    return null;
  }
}

/** A server started outside any manager, as a crashed orchestrator leaves its apps behind. */
async function leftover(dir: string, port: number, text: string): Promise<number> {
  const child = spawn('sh', ['-c', server(text)], {
    cwd: dir,
    env: { PATH: process.env.PATH, PORT: String(port) },
    stdio: 'ignore',
    detached: true,
  });
  child.unref();
  const end = Date.now() + 5000;
  while ((await answer(port)) !== text) {
    if (Date.now() > end) throw new Error('leftover server did not start');
    await new Promise((r) => setTimeout(r, 50));
  }
  return child.pid ?? 0;
}

const appSpec = (dir: string, port: number, text: string) => ({
  name: 'app',
  dir,
  command: server(text),
  env: {},
  hostPort: port,
  containerPort: port,
  restart: false,
  labels: {},
});

describe('LocalContainers', () => {
  it('stops a copy of the same app left on its port before starting it again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-local-'));
    const port = await freePort();
    const old = await leftover(dir, port, 'old');
    const c = new LocalContainers();

    await c.start(appSpec(dir, port, 'new'));
    await until(() => !alive(old));
    const end = Date.now() + 5000;
    while ((await answer(port)) !== 'new') {
      if (Date.now() > end) throw new Error('the new copy did not answer');
      await new Promise((r) => setTimeout(r, 50));
    }
    c.stopAll();
  });

  it('refuses to start on a port another program holds, and leaves that program alone', async () => {
    const port = await freePort();
    const other = await leftover(mkdtempSync(join(tmpdir(), 'pa-other-')), port, 'other');
    const c = new LocalContainers();
    try {
      await expect(
        c.start(appSpec(mkdtempSync(join(tmpdir(), 'pa-local-')), port, 'new')),
      ).rejects.toThrow(/Port \d+ is in use by another program \(pid \d+/);
      expect(alive(other)).toBe(true);
      expect(await answer(port)).toBe('other');
    } finally {
      process.kill(-other, 'SIGTERM');
    }
  });

  it('stops every process it started on shutdown', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-local-'));
    const c = new LocalContainers();
    const spec = (name: string) => ({
      name,
      dir,
      command: `echo $$ > ${name}.pid; exec sleep 30`,
      env: {},
      hostPort: 0,
      containerPort: 0,
      restart: false,
      labels: { app: 'x' },
    });
    await c.start(spec('a'));
    await c.start(spec('b'));
    expect(await c.list('app', 'x')).toEqual(['a', 'b']);
    await until(() => existsSync(join(dir, 'a.pid')) && existsSync(join(dir, 'b.pid')));
    const pids = ['a', 'b'].map((n) => Number(readFileSync(join(dir, `${n}.pid`), 'utf8')));
    expect(pids.every(alive)).toBe(true);

    c.stopAll();
    expect(await c.list('app', 'x')).toEqual([]);
    await until(() => !pids.some(alive));
  });
});

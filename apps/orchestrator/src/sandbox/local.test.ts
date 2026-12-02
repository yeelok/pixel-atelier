import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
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

describe('LocalContainers', () => {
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

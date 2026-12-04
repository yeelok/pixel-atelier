import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { lockDataDir } from './pglite.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pa-lock-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('lockDataDir', () => {
  it('holds the lock with our pid and releases it', async () => {
    const data = join(dir, 'pglite');
    const unlock = await lockDataDir(data, 0);
    expect(await readFile(`${data}.lock`, 'utf8')).toBe(String(process.pid));
    await unlock();
    await expect(readFile(`${data}.lock`, 'utf8')).rejects.toThrow();
  });

  it('refuses while another live process holds it', async () => {
    const data = join(dir, 'pglite');
    await writeFile(`${data}.lock`, String(process.ppid));
    await expect(lockDataDir(data, 300)).rejects.toThrow(/Another orchestrator .* is using/);
  });

  it('takes over a lock left by a process that has exited', async () => {
    const data = join(dir, 'pglite');
    await writeFile(`${data}.lock`, '2147483646');
    const unlock = await lockDataDir(data, 0);
    expect(await readFile(`${data}.lock`, 'utf8')).toBe(String(process.pid));
    await unlock();
  });
});

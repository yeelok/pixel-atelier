import { open, readFile, rm } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import { MIGRATIONS_DIR, type Db } from './client.js';
import * as schema from './schema.js';

/** File-backed PGlite for zero-setup local development (no Postgres server). */
export async function connectPglite(
  dataDir: string,
  opts: { lockWaitMs?: number } = {},
): Promise<{ db: Db; close: () => Promise<void> }> {
  const unlock = await lockDataDir(dataDir, opts.lockWaitMs ?? 30_000);
  try {
    const client = new PGlite(dataDir);
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
    return {
      db: db as unknown as Db,
      close: async () => {
        await client.close();
        await unlock();
      },
    };
  } catch (err) {
    await unlock();
    throw err;
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * PGlite has no lock of its own: two processes on one data directory (e.g. a restart that
 * starts before the old process has exited) overwrite each other's pages and damage the
 * database. Hold `<dataDir>.lock` with our pid; wait for a live holder to exit, take over a
 * stale one.
 */
export async function lockDataDir(dataDir: string, waitMs: number): Promise<() => Promise<void>> {
  const file = `${dataDir}.lock`;
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const fh = await open(file, 'wx');
      await fh.writeFile(String(process.pid));
      await fh.close();
      return () => rm(file, { force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    const holder = Number((await readFile(file, 'utf8').catch(() => '')).trim());
    if (!Number.isInteger(holder) || holder <= 0 || holder === process.pid || !alive(holder)) {
      await rm(file, { force: true });
      continue;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Another orchestrator (pid ${String(holder)}) is using ${dataDir}. Stop it first: two processes on one PGlite database damage it.`,
      );
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

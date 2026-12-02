import { createServer } from 'node:net';

import type { Store } from '../db/store.js';

export type PortRange = { from: number; to: number };

/** Probe whether a host port is free (local mode; Docker reports conflicts itself). */
export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once('error', () => {
      resolve(false);
    });
    srv.listen(port, '0.0.0.0', () => {
      srv.close(() => {
        resolve(true);
      });
    });
  });
}

/**
 * Random free ports from a reserved range for previews and apps (NFR-012). Claims are stored
 * in Postgres so a deployed app keeps its port across restarts.
 */
export class PortAllocator {
  constructor(
    private readonly store: Store,
    private readonly range: PortRange,
    private readonly checkFree: (port: number) => Promise<boolean> = isPortFree,
    private readonly random: () => number = Math.random,
  ) {
    if (range.from > range.to) throw new Error('invalid port range');
  }

  /** The owner's port, claiming a new random one if it has none. */
  async acquire(owner: string): Promise<number> {
    const existing = await this.store.portOwner(owner);
    if (existing !== undefined) return existing;
    const used = await this.store.usedPorts();
    const size = this.range.to - this.range.from + 1;
    if (used.size >= size) throw new Error('no free ports left in the reserved range');
    const start = Math.floor(this.random() * size);
    for (let i = 0; i < size; i++) {
      const port = this.range.from + ((start + i) % size);
      if (used.has(port)) continue;
      if (!(await this.checkFree(port))) continue;
      if (await this.store.claimPort(port, owner)) return port;
    }
    throw new Error('no free ports left in the reserved range');
  }

  async release(owner: string): Promise<void> {
    await this.store.releasePort(owner);
  }
}

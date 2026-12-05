import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig } from '../config.js';
import { Store } from '../db/store.js';
import { createTestDb } from '../testing/harness.js';
import { readWorkspaceFile } from '../workspace/safe-fs.js';
import { PortAllocator } from './ports.js';
import { SecretBox, SecretsService } from './secrets.js';

async function freshStore() {
  const { db } = await createTestDb();
  return new Store(db);
}

describe('SecretBox', () => {
  it('round-trips and uses a fresh IV each time', () => {
    const box = SecretBox.fromText(randomBytes(32).toString('hex'));
    const a = box.encrypt('s3cret');
    const b = box.encrypt('s3cret');
    expect(a).not.toBe(b);
    expect(a).not.toContain('s3cret');
    expect(box.decrypt(a)).toBe('s3cret');
  });

  it('rejects tampered data and wrong keys', () => {
    const box = new SecretBox(randomBytes(32));
    const enc = box.encrypt('value');
    const parts = enc.split(':');
    parts[3] = Buffer.from('other').toString('base64');
    expect(() => box.decrypt(parts.join(':'))).toThrow();
    expect(() => new SecretBox(randomBytes(32)).decrypt(enc)).toThrow();
    expect(() => new SecretBox(randomBytes(16))).toThrow(/32 bytes/);
  });
});

describe('SecretsService', () => {
  it('stores encrypted values and refuses reserved names', async () => {
    const store = await freshStore();
    const project = await store.createProject({ name: 'App' });
    const svc = new SecretsService(store, new SecretBox(randomBytes(32)));
    await svc.set(project.id, 'STRIPE_KEY', 'sk_test_x');
    expect(await svc.names(project.id)).toEqual(['STRIPE_KEY']);
    expect(await svc.env(project.id)).toEqual({ STRIPE_KEY: 'sk_test_x' });
    const raw = await store.listSecrets(project.id);
    expect(JSON.stringify(raw)).not.toContain('sk_test_x');
    await expect(svc.set(project.id, 'ANTHROPIC_API_KEY', 'x')).rejects.toThrow(/invalid/);
    await expect(svc.set(project.id, 'lower', 'x')).rejects.toThrow(/invalid/);
    await svc.remove(project.id, 'STRIPE_KEY');
    expect(await svc.names(project.id)).toEqual([]);
  });

  it('is disabled without a key', async () => {
    const store = await freshStore();
    const svc = new SecretsService(store, null);
    expect(svc.enabled).toBe(false);
    await expect(svc.set('x', 'A', 'b')).rejects.toThrow(/disabled/);
  });
});

describe('PortAllocator', () => {
  it('gives each owner a stable, distinct port and skips busy ones', async () => {
    const store = await freshStore();
    const busy = new Set([41000]);
    const ports = new PortAllocator(
      store,
      { from: 41000, to: 41002 },
      (p) => Promise.resolve(!busy.has(p)),
      () => 0,
    );
    const a = await ports.acquire('app:a');
    expect(a).toBe(41001);
    expect(await ports.acquire('app:a')).toBe(a);
    const b = await ports.acquire('app:b');
    expect(b).toBe(41002);
    await expect(ports.acquire('app:c')).rejects.toThrow(/no free ports/);
    await ports.release('app:a');
    expect(await ports.acquire('app:c')).toBe(41001);
  });
});

describe('readWorkspaceFile', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pa-safefs-'));
    await mkdir(join(dir, 'ws/.pixel-atelier'), { recursive: true });
    await writeFile(join(dir, 'secret'), 'TOP SECRET');
    await writeFile(join(dir, 'ws/ok.json'), '{"a":1}');
    await symlink(join(dir, 'secret'), join(dir, 'ws/.pixel-atelier/review.json'));
    await symlink('ok.json', join(dir, 'ws/inner-link.json'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('reads regular files inside the workspace', async () => {
    expect(await readWorkspaceFile(join(dir, 'ws'), 'ok.json')).toBe('{"a":1}');
  });

  it('never follows a symlink out of the workspace', async () => {
    expect(await readWorkspaceFile(join(dir, 'ws'), '.pixel-atelier/review.json')).toBeNull();
    expect(await readWorkspaceFile(join(dir, 'ws'), '../secret')).toBeNull();
    expect(await readWorkspaceFile(join(dir, 'ws'), join(dir, 'secret'))).toBeNull();
  });

  it('refuses symlinks even inside the workspace, and oversized files', async () => {
    expect(await readWorkspaceFile(join(dir, 'ws'), 'inner-link.json')).toBeNull();
    expect(await readWorkspaceFile(join(dir, 'ws'), 'ok.json', 3)).toBeNull();
    expect(await readWorkspaceFile(join(dir, 'ws'), 'missing.json')).toBeNull();
  });
});

describe('loadConfig', () => {
  it('applies safe defaults', () => {
    const c = loadConfig({ DATA_DIR: '/tmp/pa' });
    expect(c.runtime).toBe('fake');
    expect(c.sandbox).toBe('docker');
    expect(c.concurrency).toBe(1);
    expect(c.portRange).toEqual({ from: 41000, to: 41999 });
    expect(c.workspacesDir).toBe('/tmp/pa/workspaces');
    expect(c.workspacesHostDir).toBe('/tmp/pa/workspaces');
  });

  it('runs apps from their Dockerfile on the factory VM, and as processes on a laptop', () => {
    expect(loadConfig({ SANDBOX: 'host' }).apps).toBe('dockerfile');
    expect(loadConfig({ SANDBOX: 'local' }).apps).toBe('processes');
    expect(loadConfig({ SANDBOX: 'local', APPS: 'dockerfile' }).apps).toBe('dockerfile');
    expect(() => loadConfig({ APPS: 'compose' })).toThrow();
  });

  it('rejects invalid values', () => {
    expect(() => loadConfig({ RUNTIME: 'openai' })).toThrow();
    expect(() => loadConfig({ CONCURRENCY: '0' })).toThrow();
    expect(() => loadConfig({ PORT_RANGE: 'abc' })).toThrow();
  });
});

describe('loadConfig optional secret files', () => {
  it('treats a missing optional file as not configured', () => {
    const c = loadConfig({
      GITHUB_TOKEN_FILE: '/nonexistent/github_token',
      GIT_SSH_KEY_FILE: '/nonexistent/key',
      SECRETS_KEY_FILE: '/nonexistent/secrets_key',
    });
    expect(c.githubTokenFile).toBeNull();
    expect(c.sshKeyFile).toBeNull();
    expect(c.secretsKeyFile).toBeNull();
  });
});

describe('describeLine', () => {
  it('maps a diff line to the file and new line number', async () => {
    const { describeLine } = await import('../stages/executor.js');
    const diff = [
      'diff --git a/server.mjs b/server.mjs',
      '--- a/server.mjs',
      '+++ b/server.mjs',
      '@@ -1,3 +10,4 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '+const c = 4;',
    ].join('\n');
    expect(describeLine('diff', 'Code changes', diff, 7)).toBe('server.mjs:11 ("+const b = 3;")');
    expect(describeLine('diff', 'Code changes', diff, 8)).toBe('server.mjs:12 ("+const c = 4;")');
    expect(describeLine('spec', 'Spec', '# T\nline two', 2)).toBe('Spec, line 2 ("line two")');
  });
});

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AuthPolicyError, FakeLauncher, FakeRuntime, LocalLauncher } from '@pixel-atelier/runtime';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createFactory } from '../app.js';
import { loadConfig } from '../config.js';
import { FakeContainers } from '../sandbox/containers.js';
import { InMemoryQueue } from '../scheduler/queue.js';
import { createTestDb } from '../testing/harness.js';
import { CLAUDE_LOGIN_PAUSE } from './executor.js';

/** What happens to a run when the `claude` CLI on the factory isn't logged in. */
describe('agent auth failures', () => {
  let dir: string;
  let factory: Awaited<ReturnType<typeof createFactory>>;
  let queue: InMemoryQueue;
  let runtime: FakeRuntime;
  const logs: string[] = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pa-auth-'));
    const config = loadConfig({ DATA_DIR: dir, SANDBOX: 'local', RUNTIME: 'fake' });
    const { db } = await createTestDb();
    queue = new InMemoryQueue((err) => logs.push(String(err)));
    runtime = new FakeRuntime();
    factory = await createFactory(
      config,
      (level, msg, extra) => logs.push(`${level} ${msg} ${JSON.stringify(extra ?? {})}`),
      {
        db,
        queue,
        runtime,
        containers: new FakeContainers(),
        sandbox: new LocalLauncher(['PATH', 'HOME', 'TMPDIR', 'LANG']),
        provider: null,
        checkPortFree: () => Promise.resolve(true),
      },
    );
    await factory.start({ listen: false, watchdogIntervalMs: 0 });
  });

  afterEach(async () => {
    await factory.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await queue.idle();
      await factory.bus.flush();
    }
  };

  const startRun = () =>
    factory.engine.createRun({ title: 'Hello page', kind: 'greenfield', input: 'Say hello.' });

  it('pauses with a plain message when the OAuth session expired', async () => {
    runtime.setScript(() => ({
      ok: false,
      text: 'Failed to authenticate: OAuth session expired and could not be refreshed',
      error: {
        kind: 'auth',
        message: 'Failed to authenticate: OAuth session expired and could not be refreshed',
        resetsAt: null,
      },
    }));
    const run = await startRun();
    await settle();
    const after = await factory.store.getRun(run.id);
    expect(after?.stage).toBe('paused');
    expect(after?.pausedReason).toBe(CLAUDE_LOGIN_PAUSE);
    // Asked once: no retries, no rework.
    expect(runtime.calls).toHaveLength(1);
    // The CLI's own words still reach the log for whoever fixes it.
    expect(logs.some((l) => l.includes('OAuth session expired'))).toBe(true);
  });

  it('pauses at once when the runtime has no credentials to use', async () => {
    runtime.setScript(() => {
      throw new AuthPolicyError('cli-subscription mode needs an OAuth token');
    });
    const run = await startRun();
    await settle();
    const after = await factory.store.getRun(run.id);
    expect(after?.stage).toBe('paused');
    expect(after?.pausedReason).toBe(
      "Claude can't run on the factory: cli-subscription mode needs an OAuth token. Fix that, then Resume",
    );
    expect(runtime.calls).toHaveLength(1);
  });

  it('works again after Resume once Claude is logged in', async () => {
    runtime.setScript(() => ({
      ok: false,
      error: { kind: 'auth', message: 'Not logged in · Please run /login', resetsAt: null },
    }));
    const run = await startRun();
    await settle();
    expect((await factory.store.getRun(run.id))?.stage).toBe('paused');
    runtime.setScript(() => undefined);
    await factory.engine.resume(run.id);
    await settle();
    // The fake agent wrote nothing, but the run moved past the auth failure.
    expect(runtime.calls.length).toBeGreaterThan(1);
    expect((await factory.store.getRun(run.id))?.pausedReason).not.toBe(CLAUDE_LOGIN_PAUSE);
  });
});

/** A token replaced on disk (`claude setup-token`) is picked up without restarting the factory. */
describe('Claude token file', () => {
  let dir: string;
  let factory: Awaited<ReturnType<typeof createFactory>>;
  let queue: InMemoryQueue;
  let launcher: FakeLauncher;
  let tokenFile: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pa-token-'));
    tokenFile = join(dir, 'claude_oauth_token');
    await writeFile(tokenFile, 'token-one\n');
    const config = loadConfig({
      DATA_DIR: dir,
      SANDBOX: 'local',
      RUNTIME: 'cli-subscription',
      CLAUDE_OAUTH_TOKEN_FILE: tokenFile,
    });
    const { db } = await createTestDb();
    queue = new InMemoryQueue(() => undefined);
    // No `claude` really runs: every process exits without output.
    launcher = new FakeLauncher();
    factory = await createFactory(config, () => undefined, {
      db,
      queue,
      containers: new FakeContainers(),
      sandbox: launcher,
      provider: null,
      checkPortFree: () => Promise.resolve(true),
    });
    await factory.start({ listen: false, watchdogIntervalMs: 0 });
  });

  afterEach(async () => {
    await factory.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await queue.idle();
      await factory.bus.flush();
    }
  };

  const tokensSent = () =>
    launcher.specs.filter((s) => s.cmd[0] === 'claude').map((s) => s.env.CLAUDE_CODE_OAUTH_TOKEN);

  it('reads the token file again for every agent run', async () => {
    await factory.engine.createRun({ title: 'One', kind: 'greenfield', input: 'Say hello.' });
    await settle();
    expect(tokensSent()[0]).toBe('token-one');

    await writeFile(tokenFile, 'token-two\n');
    const before = tokensSent().length;
    await factory.engine.createRun({ title: 'Two', kind: 'greenfield', input: 'Say hi.' });
    await settle();
    expect(tokensSent().slice(before)[0]).toBe('token-two');
  });

  it('pauses with a plain message when the token file is emptied', async () => {
    await writeFile(tokenFile, '');
    const run = await factory.engine.createRun({
      title: 'One',
      kind: 'greenfield',
      input: 'Say hello.',
    });
    await settle();
    const after = await factory.store.getRun(run.id);
    expect(after?.stage).toBe('paused');
    expect(after?.pausedReason).toBe(
      `Claude can't run on the factory: the Claude token could not be read (secret file is empty: ${tokenFile}). Fix that, then Resume`,
    );
    expect(tokensSent()).toHaveLength(0);
  });
});

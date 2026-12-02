import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { defineConfig, devices } from '@playwright/test';

/**
 * Runs the built orchestrator (fake agents, local sandbox, fresh PGlite) and the built web app,
 * then drives them through a browser. Build first: `pnpm e2e` from the repo root does both.
 */
const root = resolve(import.meta.dirname, '../..');
const ORCH_PORT = 4610;
const WEB_PORT = 3610;
const gracefulShutdown = { signal: 'SIGTERM', timeout: 10_000 } as const;

export default defineConfig({
  testDir: 'specs',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${String(WEB_PORT)}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node ../../tests/e2e/scripts/orchestrator.mjs',
      cwd: join(root, 'apps/orchestrator'),
      url: `http://127.0.0.1:${String(ORCH_PORT)}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      gracefulShutdown,
      env: {
        HOST: '127.0.0.1',
        PORT: String(ORCH_PORT),
        DATA_DIR: join(tmpdir(), 'pixel-atelier-e2e'),
        RUNTIME: 'fake',
        SANDBOX: 'local',
        FAKE_AGENT_DELAY_MS: '150',
        PUBLIC_HOST: '127.0.0.1',
        PORT_RANGE: '42200-42299',
        LOG_LEVEL: 'warn',
      },
    },
    {
      command: `pnpm exec next start --hostname 127.0.0.1 --port ${String(WEB_PORT)}`,
      cwd: join(root, 'apps/web'),
      url: `http://127.0.0.1:${String(WEB_PORT)}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      gracefulShutdown,
      env: { ORCHESTRATOR_URL: `http://127.0.0.1:${String(ORCH_PORT)}` },
    },
  ],
});

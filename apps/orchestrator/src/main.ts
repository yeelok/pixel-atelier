import { createFactory } from './app.js';
import { loadConfig } from './config.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;

const config = loadConfig();
const min = LEVELS[config.logLevel];
const log = (
  level: 'info' | 'warn' | 'error',
  msg: string,
  extra: Record<string, unknown> = {},
) => {
  if (LEVELS[level] < min) return;
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), level, msg, ...extra })}\n`,
  );
};

const factory = await createFactory(config, log);
await factory.start();

let stopping = false;
const shutdown = (signal: string) => {
  if (stopping) return;
  stopping = true;
  log('info', 'shutting down', { signal });
  factory.stop().then(
    () => process.exit(0),
    (err: unknown) => {
      log('error', 'shutdown failed', { err: String(err) });
      process.exit(1);
    },
  );
};
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});

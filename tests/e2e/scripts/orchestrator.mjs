// Starts the built orchestrator for the e2e suite on a fresh data directory.
import { rmSync } from 'node:fs';

rmSync(process.env.DATA_DIR, { recursive: true, force: true });
await import('../../../apps/orchestrator/dist/main.js');

import { z } from 'zod';

/**
 * `pixel-atelier.json` at the repo root. It tells the factory how to run the app, so the
 * orchestrator never has to guess a stack (FR-017 lets every project pick its own).
 */
export const AppManifest = z.object({
  /** Install dependencies, e.g. "npm ci". */
  install: z.string().min(1),
  /**
   * Run the automated tests. Should write a Jest-compatible JSON report to
   * `.pixel-atelier/test-results.json` (Vitest: `--reporter=json --outputFile=...`).
   */
  test: z.string().min(1),
  /** Production build, e.g. "npm run build". Optional for apps with no build step. */
  build: z.string().min(1).optional(),
  /** Start the app in production mode. It must listen on the PORT environment variable. */
  start: z.string().min(1),
  /** Port the app listens on inside its container when PORT is set to it. */
  port: z.int().min(1).max(65535).default(3000),
  /** Path that returns 2xx when the app is healthy. */
  healthPath: z.string().startsWith('/').default('/'),
  /**
   * For apps with `compose.yaml`: the service that serves the app, which gets `PORT`, the
   * settings and the published port. The factory uses "app" when this is left out (ADR-0010).
   */
  service: z.string().min(1).optional(),
});
export type AppManifest = z.infer<typeof AppManifest>;

export function parseManifest(json: string): AppManifest {
  return AppManifest.parse(JSON.parse(json));
}

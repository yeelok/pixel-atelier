import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Each test file starts an in-process Postgres (PGlite) and runs migrations, which is slow
    // when Turborepo runs every package's tests at once.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

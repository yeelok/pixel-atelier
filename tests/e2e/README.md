# tests/e2e

Playwright end-to-end tests. They start the **built** orchestrator and web app and drive them through Chromium:

- The orchestrator runs with fake agents, the local sandbox and a fresh PGlite database in the OS temp dir.
- The orchestrator listens on port 4610, the web app on 3610, and deployed apps use ports 42200–42299.

The suite covers:

- A greenfield run through all three gates, with an inline comment and a rework round at the spec gate, the preview at the release gate, and deploying the app.
- The office view: canvas, list view and time-lapse replay.
- Projects: adding one by name and starting a change from it.
- A routine run whose gates approve themselves, and its report with QA evidence.
- The PM's questions with pictures, answered with clicks.
- Clearing finished runs and inbox messages.
- No sideways scrolling at phone width.

```bash
pnpm --filter @pixel-atelier/e2e exec playwright install chromium   # once
pnpm e2e                                                             # build, then test
```

The suite is not part of `pnpm check`: it needs a browser and takes about 30 s on top of the builds. CI runs it in its own job.

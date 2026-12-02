# images/factory-runner

The one container image for everything the factory runs (NFR-007):

- **agents**: `claude -p …` with the workspace at `/workspace`
- **checks**: the app's `install`, `test` and `build` commands
- **previews** and **deployed apps**: the app's `start` command
- **QA**: Playwright with Chromium for acceptance checks

It contains Node 24 (with corepack for pnpm/yarn), git, ripgrep, jq, build tools, Claude Code CLI and Playwright with Chromium. It runs as `node` (uid 1000) with no secrets baked in. The orchestrator passes the Claude token per run as an environment variable and never mounts the SSH key or GitHub token ([ADR-0005](../../docs/adr/0005-workspace-trust-and-sandbox.md)).

```bash
docker build -t pixel-atelier-runner:latest images/factory-runner
```

Bump `CLAUDE_CODE_VERSION` / `PLAYWRIGHT_VERSION` with `--build-arg` or in the Dockerfile. Pick releases at least two weeks old.

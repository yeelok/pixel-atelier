# apps/orchestrator

The factory's engine (Fastify): run pipeline, job queue, agents, git, previews, deploys, and the REST + SSE API the dashboard uses. Design: [architecture overview §3](../../docs/architecture/overview.md#3-orchestrator-components-c4-level-3), [ADR-0004](../../docs/adr/0004-orchestrator-internals.md).

| Folder                      | What it does                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/pipeline`              | XState run machine and `PipelineEngine` (stages, gates, pause/resume), PM question rounds                                                   |
| `src/scheduler`             | Job queue: pg-boss with Postgres, in-memory without                                                                                         |
| `src/stages`                | Stage executor: runs agents per stage, checks (install/test/build), review, QA evidence in headless Chromium, merge                         |
| `src/agents`                | Roster: the six core agents and temp hires                                                                                                  |
| `src/sandbox`               | Where agents and apps run: Docker runner containers, the VM itself, or a laptop (`SANDBOX`); apps from their `Dockerfile` or `compose.yaml` |
| `src/services`              | Ports, previews, deploys, projects, encrypted project secrets, settings                                                                     |
| `src/workspace`             | Trusted git mirror per project: fetches agents' work and pushes over SSH (ADR-0005)                                                         |
| `src/watchdog`, `src/usage` | Stuck-run backstop (FR-018) and the global usage-limit pause                                                                                |
| `src/events`, `src/http`    | Event bus (stored, then fanned out over SSE) and the HTTP API                                                                               |
| `src/db`                    | Drizzle schema and store; Postgres, or PGlite in `DATA_DIR` for development                                                                 |
| `src/dev`                   | Fake agents for `RUNTIME=fake`                                                                                                              |

## Settings

Environment variables, read in `src/config.ts`. Secrets are read from files, never from variables. [deploy/README.md](../../deploy/README.md) covers the ones the factory VM needs.

| Variable                                                         | Default                                                 | Meaning                                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `HOST`, `PORT`                                                   | `0.0.0.0`, `4000`                                       | Where the API listens                                                                           |
| `DATABASE_URL`                                                   | none                                                    | Postgres. Without it: PGlite in `DATA_DIR` and an in-memory queue (development only)            |
| `DATA_DIR`                                                       | `./data`                                                | Database, mirrors, question pictures, evidence                                                  |
| `WORKSPACES_DIR`, `APPS_DIR`                                     | `DATA_DIR/workspaces`, `DATA_DIR/apps`                  | Run workspaces and deployed apps. `*_HOST_DIR`: the same paths as the Docker host sees them     |
| `RUNTIME`                                                        | `fake`                                                  | `cli-subscription`, `api-key` or `fake`                                                         |
| `CLAUDE_OAUTH_TOKEN_FILE`, `ANTHROPIC_API_KEY_FILE`              | none                                                    | Claude credentials for the two real runtimes                                                    |
| `CLAUDE_MODEL`                                                   | CLI default                                             | Default model (Settings can choose one per stage)                                               |
| `AGENT_TIMEOUT_MIN`                                              | `120`                                                   | Kill one agent invocation after this long                                                       |
| `FAKE_AGENT_DELAY_MS`                                            | `400`                                                   | Pace of the fake agents                                                                         |
| `SANDBOX`                                                        | `docker`                                                | `docker` (runner containers), `host` (the factory VM, ADR-0009) or `local` (a laptop, ADR-0008) |
| `APPS`                                                           | `dockerfile` on host, `processes` on local              | How previews and apps run outside `SANDBOX=docker`                                              |
| `RUNNER_IMAGE`, `RUNNER_USER`, `RUNNER_MEMORY_MB`, `RUNNER_CPUS` | `pixel-atelier-runner:latest`, `1000:1000`, `4096`, `2` | Runner containers                                                                               |
| `AGENT_NETWORK`, `APPS_NETWORK`                                  | `pixel-atelier-agents`, `pixel-atelier-apps`            | Docker networks                                                                                 |
| `LOCAL_INHERIT_ENV`                                              | empty                                                   | Extra host variables passed to local agents                                                     |
| `CONCURRENCY`                                                    | `1`                                                     | Agents working at once (NFR-009); above 1, temp hires appear                                    |
| `PUBLIC_HOST`                                                    | `localhost`                                             | Host or IP in preview and app links                                                             |
| `PORT_RANGE`                                                     | `41000-41999`                                           | Ports for previews and apps                                                                     |
| `PREVIEW_HEALTH_TIMEOUT_SEC`, `DEPLOY_HEALTH_TIMEOUT_SEC`        | `300`, `900`                                            | How long an app may take to become healthy                                                      |
| `GIT_SSH_KEY_FILE`, `GITHUB_TOKEN_FILE`                          | none                                                    | Git push and the GitHub API; each is off when its file is missing                               |
| `GITHUB_OWNER`, `GITHUB_OWNER_IS_ORG`                            | none, `false`                                           | Where new repositories are created                                                              |
| `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`                            | `PixelAtelier`, `factory@pixel-atelier.local`           | Author of the factory's commits                                                                 |
| `SECRETS_KEY_FILE`                                               | none                                                    | 32-byte key for project secrets                                                                 |
| `WATCHDOG_SAME_FAILURES`, `WATCHDOG_NO_PROGRESS_MIN`             | `5`, `30`                                               | Watchdog thresholds (FR-018)                                                                    |
| `LOG_LEVEL`                                                      | `info`                                                  | `debug`, `info`, `warn` or `error`                                                              |

```bash
SANDBOX=local RUNTIME=fake pnpm --filter @pixel-atelier/orchestrator start   # after pnpm build
pnpm --filter @pixel-atelier/orchestrator test
```

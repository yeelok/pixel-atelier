# Build Progress

_Living log for the overnight MVP build on branch `claude/factory-mvp`. Newest first inside each section._

## Status

| # | Slice | State |
|---|---|---|
| 1 | Orchestrator core: Postgres + Drizzle, XState run machine, job queue, event bus + SSE, fake runtime | Done |
| 2 | Claude Code CLI runtime + stream-json parser | In progress (parser, CLI runtime, local launcher done) |
| 3 | Watchdog (FR-018) | Done in engine; wiring into executor pending |
| 4 | `factory-runner` image | Pending |
| 5 | GitProvider (GitHub) | Pending |
| 6 | Port allocator + deploy | Pending |
| 7 | Web dashboard + gate views | Pending |
| 8 | Office view (placeholder sprites) | Pending |
| 9 | Playwright e2e | Pending |

## Decisions made without the owner

Each links to an ADR or doc where it matters. Review these first.

- **[ADR-0004](adr/0004-orchestrator-internals.md)** (Proposed) collects the design calls. Most worth a look:
  - Paused runs resume **in the stage they paused in**, not from Spec (the overview diagram showed Queued → Spec).
  - Watchdog "progress" includes the agent editing files, not only commits/test changes.
  - The **API-key fallback runs the same Claude Code CLI with `ANTHROPIC_API_KEY`** rather than the Agent SDK.
  - A usage limit is **global**: everyone goes on break and paused runs auto-resume at the reset time.
  - Agents report through files (`pixel-atelier.json` manifest, `.pixel-atelier/*.json`).
- Pinned `pg-boss` to **12.40.0** instead of 12.40.1: pnpm's minimum-release-age policy rejected the 2-day-old release, and I chose not to add a policy exception.

## Needs the owner

1. **Log in the standalone `claude` CLI** on the dev Mac (`claude auth status` reports `loggedIn: false`; a probe on 2026-12-03 returned "OAuth session expired"). Until then the opt-in real-CLI smoke test cannot run here. On the factory VM, create the long-lived token with `claude setup-token` and store it as described in `deploy/README.md`.
2. **Q-007** (sprite tool) and **Q-013** (vision goals) are still open. The office uses placeholder blocks meanwhile.

## Log

- 2026-12-03 — Slice 1 committed: events API contracts, runtime parser/CLI runtime, roles + prompts, Drizzle schema and migration, PipelineEngine (XState), in-memory and pg-boss queues, roster, usage-limit state, watchdog, Fastify REST + SSE. 54 tests.

- 2026-12-03 — Branch `claude/factory-mvp` created. Probed the real `claude` CLI (v2.1.299) stream-json output; kept the sanitized auth-failure stream as a parser fixture.

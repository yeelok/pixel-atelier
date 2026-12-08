# 0004. Orchestrator internals and agent conventions

- Status: Proposed (made during the overnight build, 2026-12-03; needs owner review)
- Date: 2026-12-03
- Related: ADR-0002, ADR-0003, [architecture overview §3–5](../architecture/overview.md), FR-016, FR-018, FR-020, NFR-009
- Revised: 2026-12-08, file table and permission modes brought in line with the code (QA plan, PM questions, gate checks; ADR-0007, ADR-0009, ADR-0011)

## Context
ADR-0003 fixed the stack. Building the orchestrator needed smaller decisions that the overview leaves open: how the run machine and the queue cooperate, how restarts and usage limits behave, what counts as "progress" for the watchdog, and how agents hand results back to the orchestrator.

## Decisions

### Run machine and engine
- The XState machine is **pure**. The `PipelineEngine` applies one event at a time per run (a per-run lock), persists `{stage, context}` to `runs.snapshot`, and only then runs side effects (schedule a stage job, open a gate, notify).
- **Paused → Queued → the stage it was paused in.** The overview's diagram sends Queued to Spec; the machine keeps `resumeTo` so a resumed build doesn't restart from the spec. Queued is transient: the engine sends `START` straight away and the stage job then waits in the queue.
- **Stop** is allowed from Paused, Queued and the three gates. Stopping a working stage pauses it first (aborting the agent), then stops.
- **Job epochs**: every scheduled stage attempt bumps `runs.job_epoch`, and the job carries the epoch. A job whose epoch or stage no longer matches the run is dropped. On boot the engine reschedules every run sitting in a work stage, so a crash never strands a run and an old job retried by pg-boss is harmless.

### Queue
- `JobQueue` interface with two queues: `stage` (concurrency = configured agents, default 1, NFR-009) and `resume` (usage-window resets).
- **pg-boss** in production. An **in-memory queue** for tests and zero-setup local development (no Postgres needed; see below).
- Stage jobs expire after 6 hours (a long build loop), with one retry.

### Usage limits
- A usage limit is **global**: when one agent hits it, the whole office goes on break, the run pauses with reason `Usage limit reached; resumes at …`, and a `resume` job fires at the reset time. While the limit is in force no new stage starts; any run that reaches the front of the queue is paused the same way.
- Reset time comes from the CLI (`rate_limit_event.resetsAt`, the legacy `|epoch` suffix, or "resets 3pm"). If none is given, retry after 1 hour.

### Watchdog (FR-018)
- **Same failure 5×**: failed attempts are normalized (numbers, hashes, durations, temp paths stripped) and hashed; five identical signatures in a row pause the run. A different failure resets the count.
- **No progress 30 min**: "progress" is a new commit, a change in test results, or the agent changing files (an Edit/Write tool call). The commit-only reading in the overview would pause any agent working longer than 30 minutes before the orchestrator commits. The clock starts when the stage attempt starts.
- Owner **resume** clears the failure count.

### Agent runtime (refines ADR-0002)
- The prompt goes to `claude -p` on **stdin**; role instructions go in `--append-system-prompt` (the generated repo keeps its own CLAUDE.md, if any).
- Inside runner containers agents run with `--permission-mode bypassPermissions` (the container is the sandbox: non-root, no host mounts except the workspace). Local development uses `acceptEdits` with an allow-list of commands (ADR-0008), and the factory VM uses `auto` (ADR-0009).
- **API-key fallback runs the same CLI with `ANTHROPIC_API_KEY`** instead of switching to the Agent SDK. One code path, one stream parser; the paid fallback remains a config change. Revisit if the CLI stops accepting API keys in `-p` mode.
- The runtime **refuses to start** if `ANTHROPIC_API_KEY` is present in subscription mode, and local processes inherit only an allow-list of host variables.

### Agent ↔ orchestrator file conventions
Agents report through files, not chat output (`packages/roles/src/conventions.ts`):

| File | Written by | Purpose |
|---|---|---|
| `docs/runs/<runId>/spec.md` | PM | Spec with `- [ ] AC-n: …` acceptance criteria (FR-020) |
| `docs/runs/<runId>/design.md`, `tasks.md` | Architect | Design and task plan |
| `docs/adr/NNNN-*.md` | Architect | Per-project stack ADR (FR-017) |
| `pixel-atelier.json` | Architect | install / test / build / start commands, port, health path |
| `.pixel-atelier/test-results.json` | test command | Jest-compatible JSON report |
| `.pixel-atelier/review.json` | Reviewer | Verdict and line-anchored findings (FR-013) |
| `.pixel-atelier/qa-plan.json` | QA | Browser and HTTP checks per acceptance criterion; the orchestrator runs them (FR-020, FR-028, ADR-0007) |
| `.pixel-atelier/gate-check.json` | Stage's agent | Whether the owner should look at this stage's work (FR-027, ADR-0007) |
| `.pixel-atelier/questions.json`, `.pixel-atelier/questions/` | PM | Questions for the owner and their pictures, written instead of the spec (FR-033, ADR-0011) |
| `coverage/coverage-summary.json` | test command | Coverage summary, if the app measures it (FR-015) |

`.pixel-atelier/` is excluded from commits.

### Events
- Event ids are **monotonic ULIDs**, so events created in the same millisecond still sort in creation order; SSE catch-up (`Last-Event-ID`) depends on it.
- New event types: `run.usage_updated`, `artifact.created`, `notification.created`, `preview.ready`; `run.stage_changed` and `agent.status_changed` gained optional `reason` / `task`.

### Testing
- Store and engine tests run on **PGlite** (in-process Postgres, one instance per test file, tables truncated per test). pg-boss is exercised against a real Postgres container in an opt-in integration test.

## Consequences
- The engine can be tested end to end in milliseconds with a scripted executor.
- Restart safety relies on stage attempts being idempotent; executors must tolerate re-running a stage on an existing workspace.
- A global usage limit is simpler than per-run accounting and matches the Pro plan (one shared window).
- The owner should confirm the watchdog's broader "progress" reading and the Paused → resume-stage behaviour.

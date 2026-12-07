# Build Progress

_Living log for the overnight MVP build on branch `claude/factory-mvp`. Newest first inside each section._

## Status

| # | Slice | State |
|---|---|---|
| 1 | Orchestrator core: Postgres + Drizzle, XState run machine, job queue, event bus + SSE, fake runtime | Done |
| 2 | Claude Code CLI runtime + stream-json parser | Done (real-CLI smoke test blocked: CLI not logged in) |
| 3 | Watchdog (FR-018) | Done (engine + executor progress signals) |
| 4 | `factory-runner` image | Done (image, orchestrator Dockerfile, `deploy/compose.yaml`, VM guide) |
| 5 | GitProvider (GitHub) | Done (Octokit, mocked fetch in tests) |
| 6 | Port allocator + deploy | Done (preview + deploy services, Docker and local containers) |
| 7 | Web dashboard + gate views | Done (dashboard, run page, spec/design/release gates with inline comments) |
| 8 | Office view (placeholder sprites) | Done (all six office slices; placeholder art drawn in code) |
| 9 | Playwright e2e | Done (`pnpm e2e`, separate CI job not yet seen running) |

## Decisions made without the owner

Each links to an ADR or doc where it matters. Review these first.

- **[ADR-0011](adr/0011-pm-questions-before-the-spec.md)**: the PM always asks before the spec of a **new app**, even when the spec gate is automatic, and asks at most 3 rounds. Changes to existing apps ask only when the PM thinks it matters. The PM's pick is pre-chosen, so "Send answers" alone accepts every suggestion.
- **[ADR-0004](adr/0004-orchestrator-internals.md)** (Proposed) collects the design calls. Most worth a look:
  - Paused runs resume **in the stage they paused in**, not from Spec (the overview diagram showed Queued → Spec).
  - Watchdog "progress" includes the agent editing files, not only commits/test changes.
  - The **API-key fallback runs the same Claude Code CLI with `ANTHROPIC_API_KEY`** rather than the Agent SDK.
  - A usage limit is **global**: everyone goes on break and paused runs auto-resume at the reset time.
  - Agents report through files (`pixel-atelier.json` manifest, `.pixel-atelier/*.json`).
- **[ADR-0005](adr/0005-workspace-trust-and-sandbox.md)** (Proposed): agents' workspaces are untrusted. Work is fetched into a trusted bare mirror per project, and only the mirror pushes. Agent-written reports are read without following symlinks.
- Stage executor: the PM, Architect and Engineer agents commit inside the sandbox. The orchestrator runs install/test/build itself and treats red checks as a retry with the log fed back. The review stage also runs CI and a Reviewer agent, and blocker/major findings send the run back to Build. The deploy stage merges (a GitHub PR squash when a token is set, otherwise a local fast-forward), deploys, and then has QA check every acceptance criterion against the running app.
- `RUNTIME=fake` builds a real two-route Node app with scripted agents, so the dashboard can be demoed without Claude usage. It is the default runtime until a token is configured.
- The dashboard reaches the orchestrator through a Next.js route handler that proxies `/api/*`, SSE included. The browser sees one origin, and the orchestrator URL stays server-side (`ORCHESTRATOR_URL`).
- shadcn/ui (ADR-0003) is followed in spirit only: a few small Tailwind components in `components/ui.tsx` instead of the generator CLI. This avoids extra Radix dependencies for the MVP.
- Inline comments on docs attach to the first line of each Markdown block, and diff comments to the raw diff line. The orchestrator turns both into file:line or quoted text for the agent.
- One runner image for agents, checks, previews and deployed apps, so build and production use the same toolchain. The image is about 2 GB because of Chromium for QA.
- Compose always passes the paths of optional secret files. A missing file means that integration is off, so one compose file serves every setup.
- Without `DATABASE_URL` the orchestrator uses file-backed PGlite and an in-memory queue (development only).
- **[ADR-0006](adr/0006-office-renderer.md)** (Proposed): the office uses PixiJS 8 directly, not `@pixi/react` as ADR-0003 said. Office state is a pure reducer over events, so it is unit-tested and replayed from recorded events. All art is data in `sprites.ts`. Sound is off by default.
- The office shows one shared floor with colour-coded folders per project (not one floor per project).
- Office home (FR-023): panels and the run drawer live in the URL (`?panel=inbox`, `?run=ID`), so the header bell, links and the back button work. Shortcuts use single keys and are ignored while typing.
- The office keeps the standard floor plan's room order and stretches its rooms to fill the window exactly, with aligned staff desks inside the team rooms and decor on spare floor; phones get a tall plan (S4-Q47–Q50). Switching puts everyone back at their desk rather than animating the move. Background staff are renderer-only scenery, never factory agents; temps take the spare desks nearest their team and the staffer there steps away.
- Idle agents wander only while idle and never with reduced motion. Spots hold one person each. Small talk is a fixed list of our own lines.
- The Playwright suite runs the **built** orchestrator (fake agents, local sandbox, fresh PGlite) and web app. It is kept out of `pnpm check` (needs a browser, adds builds) and runs as its own `e2e` job in CI.
- Pinned `pg-boss` to **12.40.0** instead of 12.40.1: pnpm's minimum-release-age policy rejected the 2-day-old release, and I chose not to add a policy exception.

- **[ADR-0007](adr/0007-automatic-gates-and-qa-evidence.md)** (Proposed), S4-Q57: gates approve themselves unless an agent or a factory rule says the owner should decide (thresholds: 12 criteria, 20 tasks, 1500 changed lines, high risk, unchecked criteria, an earlier rejection). QA writes a plan that the orchestrator runs in its own headless Chromium, so the screenshots are the factory's record, not the agent's. Deleting a project keeps its GitHub repository. The no-comments rule is for generated apps only. All listed in Q-014.
- **[ADR-0008](adr/0008-agent-commands-in-local-development.md)** (Proposed), S4-Q64: in local development agents may run read-only git, the npm install/test/build steps, the manifest's plain commands and, for QA, `curl` to the preview's exact origin. Nothing else is allowed, since the factory already runs those same commands on their code.
- **[ADR-0009](adr/0009-agents-on-the-factory-vm.md)** (Accepted, owner's choice), S4-Q65: on the factory VM agents run on the VM in auto mode and apps run from their Dockerfile. NFR-013 and NFR-014 no longer hold there; the deploy guide asks for a factory-only GitHub organization and token.
- **[ADR-0010](adr/0010-compose-apps.md)** (Accepted), S4-Q66: an app with `compose.yaml` runs as a compose project; the service `app` serves it unless the manifest names another as `service`. A live app's volumes stay across deploys and go when its project is deleted (S4-Q67).

## Needs the owner

1. **Set up the factory VM** with `deploy/README.md` (ADR-0009), then start one small run. It confirms what this Mac couldn't: auto mode with a `claude setup-token` token on Linux, and the GitHub token's pull-request and merge permissions.
2. **Check the new `e2e` CI job** on the first pull request. It passes locally but has not run on GitHub yet (I don't use `gh` for this repo).
3. **Q-007** (sprite tool) and **Q-013** (vision goals) are still open. The office uses our own hand-drawn sprites meanwhile.

## Log

- 2026-12-07: The install script offers your own SSH key. With no `git_ssh_key` yet, it looks for `~/.ssh/id_ed25519`, `id_ecdsa`, `id_rsa`; one without a passphrase (`ssh-keygen -y -P ''`) is offered (default yes, with a note that it reaches all your repositories) and linked as `git_ssh_key`, so a later key change follows. A key with a passphrase is skipped with a reason. Checked in a Debian 12 container: accept, decline, passphrase, no key, and a second run.
- 2026-12-07: VM install script (`deploy/vm/install.sh`). Each step checks, then fixes unless `--check`: OS and sudo, `~/pixel-atelier` (symlinked if the checkout is elsewhere), basic apt tools, Docker from Docker's apt repo (deb822 source), the docker group (a reboot note when it isn't active yet; services wait for it), Node.js 24 from NodeSource, Corepack pnpm, gh from GitHub's apt repo, Claude Code from the native installer, linger, `pnpm install --frozen-lockfile && pnpm build`, Playwright Chromium with deps, `factory.env` (random Postgres password in both places, PUBLIC_HOST defaulting to the first `hostname -I` address, GITHUB_OWNER and org flag), secrets (mode 600 in a 700 folder; the GitHub token goes to curl through `-K -`, never on a command line), Postgres health, unit files (copied when changed, restarted after a rebuild) and a dashboard health check. Checked with shellcheck and on a fresh Ubuntu 24.04 container.
- 2026-12-07: Owner's notes on the questions (S4-Q69). `AnswerQuestionsRequest.notes` (optional, up to 4000) is stored as `QuestionRound.notes` (default empty, so older rounds still parse). `answersSection` quotes them under "More requirements from the owner"; spec items may cite "(owner's notes)"; the ask-again rule mentions notes. Dashboard: "Anything else?" text box; "Your answers" lists the notes. Tests: executor (stored and trimmed), roles (quoted in the prompt), e2e (typed and stored).
- 2026-12-07: PM questions (S4-Q68). New stage `questions` (`spec --ASK--> questions --ANSWER--> spec`, STOP fails the run) and StageOutcome `ask`. `spec()` sets `ask` to must (greenfield, no rounds yet), may, or no (3 rounds); when the PM writes `.pixel-atelier/questions.json` instead of the spec, `askOwner` validates it (`QuestionsFile`, one retry with the errors), copies pictures (up to 1 MB) to `DATA_DIR/questions/<run>/r<n>-<file>`, saves the round in kv `questions:<run>`, emits `questions.asked` and notifies. `GET /api/runs/:id/questions/:file` serves pictures with `nosniff` and a CSP (sandboxed, no network); the web proxy forwards both. `POST /api/runs/:id/answers` checks answers (`checkAnswers`: 400/409) and emits `questions.answered`. The spec prompt gains a questions section and "The owner's answers", and the spec lists FR-n and NFR-n with their source answer. Office: the stage sits at the owner's zone like a gate. Dashboard: `QuestionsPanel` and "Your answers" at the spec gate. Fake PM asks for `[questions]` runs. Checked: executor test (asking, pictures, headers, path traversal, 400/409, run reaches done), roles test, e2e test. ADR-0011.
- 2026-12-05: Compose apps (S4-Q66). `DockerfileContainers.start` looks for `compose.yaml` (or the other names compose accepts) in the app's folder. With one: `compose config --services` for the service names (warning lines skipped) (fails clearly if `app`, or the manifest's new optional `service`, is missing), a temporary override (`container_name`, `ports: !override` with the allocated port and `environment` names for the serving service; `container_name: !reset null` and `ports: !reset []` for the rest; labels; `restart`), then `build`, `rm --force <name>`, `up --detach --remove-orphans`, and a prune of the project's dangling images. `remove(name)` runs `compose --project-name <name> down --remove-orphans --rmi local --volumes` from `tmpdir()`, then the Dockerfile cleanup; project deletion removes the app's volumes too (S4-Q67). `logs` returns `compose logs` for every service when the container has a compose project label. Dockerfile starts also take down a compose project of the same name (an app that dropped `compose.yaml`). Prompts gained a compose part. Checked: unit tests with a fake docker CLI, an opt-in `PA_DOCKER_TESTS=1` test (app plus Redis by service name, host ports and fixed name overridden, preview volumes removed, a live app's Redis data kept across a redeploy, its volume gone on removal) on Docker 29.4 / Compose 5.1, and full fake runs with `SANDBOX=host`: one whose engineer wrote a `compose.yaml` with Redis (local patch, not committed; preview and app ran as compose projects with only the app port published, the preview volume went at the gate, the app volume stayed after project deletion, before S4-Q67 changed that), and one Dockerfile-only. ADR-0010.
- 2026-12-05: Factory VM (S4-Q65). Config `SANDBOX=host` (permission mode `auto`; ports checked like local) and `APPS=processes|dockerfile` (default dockerfile on host). `DockerfileContainers` drives the docker CLI: `build --label pixel-atelier=app`, `run --env NAME` (values via env), `--publish host:container`, restart `unless-stopped` for apps; `remove` deletes the image too; stale images pruned. Preview start failures (a Dockerfile that doesn't build) go back to build. Architect and Engineer prompts get a Dockerfile section when `appsFromDockerfile`. Fake engineer writes a Dockerfile. Checked: opt-in `PA_DOCKER_TESTS=1` test against Docker 29.4, and a full fake run with `SANDBOX=host` on this Mac (preview and app built from the Dockerfile, AC-3 covered by tests, app kept running across a restart). `deploy/vm/run-orchestrator.sh` checked with throwaway settings.
- 2026-12-05: Covered by tests; agents can run commands (S4-Q64). Evidence checks have a new status `tested`: QA lists `tests` on a `manual` check, and `creditTests` accepts it when every file is a safe repo path whose workspace copy equals the reviewed commit in the trusted mirror (`git.show`), after CI passed on that commit. The release gate still asks for `not_checked`. Fake agents gained AC-3, covered by `test.mjs`. `AgentRequest.allowedCommands` becomes `--allowedTools Bash(…)` in `acceptEdits` mode; `agentCommands()` builds the list (ADR-0008), checked with the real CLI on Haiku.
- 2026-12-05: No QA on the live app (S4-Q63). The deploy stage returns done after a healthy deploy; the live evidence run, QA's "Checking the live app" and `DeployResult.internalUrl/checkUrl` are gone. The run report takes the app link from the run's deployment and always shows QA's evidence from the preview (an old run's live-app report is no longer shown: the weather run's, taken against the stale copy, read as 8 failures). The weather run was marked done with a one-off script (`run.stage_changed` paused → done) while the factory was stopped. ADR-0007 amended.
- 2026-12-05: Deploys checked a leftover app (S4-Q62). `LocalContainers.start` now frees the host port first: listeners found with `lsof` whose working folder is the app's own folder are stopped by process group (SIGTERM, then SIGKILL after 5 s); any other listener fails the start with its pid and folder. `waitHealthy` checks that the new process is still running before it trusts a probe, and `DeployService.launch` turns a start error into a failed deploy with the reason. The deploy stage assigns QA ("Checking the live app") around the live evidence run.
- 2026-12-04: TVs play only when used (S4-Q61). TV furniture lists its `players` (the game corner's two beanbag spots, or a lone TV's watching spot); `Crowd.using(spot)` is true once the claimant has arrived. The renderer shows `screenOff` on a TV with nobody at it, and `tvStand` is drawn switched off.
- 2026-12-04: Fixed office camera (S4-Q60). The renderer no longer pans, zooms, follows an agent or jumps to a room: `fit()` is private and runs on every resize, the wheel listener only blocks page zoom, and the canvas has `touch-action: none`. The toolbar keeps only Replay; the F key and the Room, Follow and Fit controls are gone, and the Team panel selects an agent instead of following it.
- 2026-12-04: Projects absorb Apps; database repair; clearing lists (S4-Q59). The owner's run page failed with a 500 that was never logged (Fastify logger off): `missing chunk number 0 for toast value … in pg_toast_16396` on `artifacts`. Seven artifacts (spec, design, ADR, task plan, two diffs, one review) and several index entries were damaged. Cause: `server.close()` waited forever on open SSE streams, so a restarted orchestrator overlapped the old one and both wrote the PGlite folder. Fixes: Fastify `forceCloseConnections`, a 15 s shutdown limit in `main.ts`, `<DATA_DIR>/pglite.lock` with the pid (`lockDataDir`: wait up to 30 s for a live holder, take over a stale one), and `onError` logging for 500s. The owner's database was rebuilt into a fresh PGlite by sequential scans (indexes off), copying all 790 rows and rebuilding the seven artifacts from the runs' git history and workspace files; the damaged original is kept as `DATA_DIR/pglite.damaged-2026-12-04`. App status is now a probe of the app's address, so an app left running by a crashed orchestrator counts as up and is not relaunched over. Runs: `cleared_at` (migration 0001), `POST /api/runs/clear`; notifications: `DELETE /api/notifications`.
- 2026-12-04: Relaunch deployed apps (FR-030, S4-Q58). `DeployService.status` checks the app's process and health path; `relaunch` starts it again from `DATA_DIR/apps/<slug>` (the deployed commit) with its manifest and project secrets on the same port, and keeps the last failure with the app's logs; `relaunchStopped` runs at startup for every deployment marked running whose process is gone. `POST /api/projects/:id/app/relaunch` answers 202 at once and is refused while a run is deploying that project; the web polls the status until the relaunch ends. The Deployed apps panel shows each app's name, state and the Relaunch button.
- 2026-12-04: Claude token re-read per run. `CliAuth.oauthToken` may be a function that `CliRuntime.buildEnv` calls before each run; a read error becomes an `AuthPolicyError`, which pauses the run. `app.ts` reads `CLAUDE_OAUTH_TOKEN_FILE` once at startup (a missing file still fails fast) and then on every run. `CLAUDE_LOGIN_PAUSE` no longer asks for a restart. Tested in the runtime tests and a factory test that swaps the token file between two runs.
- 2026-12-04: Merge retry and Claude login pauses. `GitHubProvider.mergePullRequest` fetches the pull request before each attempt, returns if it is already merged, retries "Base branch was modified" (405) with 2/5/10 s backoff, and throws `MergeConflictError` on conflicts. `stages/merge.ts` handles that error by merging the default branch into the run branch inside the mirror (`GitService.updateBranch`, `git merge-tree --write-tree`, git 2.38+), force-pushing and merging once more; a real conflict pauses with the pull request link. A new `pullRequestState` lets Resume pick up a pull request the owner merged by hand. `agent()` maps auth errors to the `CLAUDE_LOGIN_PAUSE` message and `AuthPolicyError` to an immediate pause. The runtime has a new real-CLI fixture, `not-logged-in.jsonl` (v2.1.335, from a probe with an empty config dir). Tested with mocked-fetch GitHub tests, the mirror against a local bare remote, and a fake-runtime factory test.
- 2026-12-04: Fewer reviews, evidence, settings, project deletion (S4-Q57). Gate checks are kept per gate (`gate-check:<run>:<gate>`) and shown in the run detail as `gateChecks`; the engine approves an `auto` gate on entry. `stages/evidence.ts` runs QA plans with playwright-core 1.65.1 (same browser build as the e2e suite), `stages/comments.ts` scans the diff for comments. The executor test runs a routine app through all three gates on its own with real screenshots; e2e covers settings, evidence at the release gate, the report, auto gates and deleting a project. CI's check job and the orchestrator image now install Chromium.
- 2026-12-04: Projects (FR-024, S4-Q56). `POST /api/projects` adds a project by name with an optional repo (409 if the repo is already a project); `GET /api/projects` reports `hasCode` (a repo, or the factory's local mirror). Feature runs on projects without a repo work from the local mirror instead of pausing, and any project without a repo gets one at Design when GitHub is set up (not just new apps). The web app keeps projects in its shared state, with a Projects panel and a project picker in New run. Tested in `server.test.ts`, the fake-agent factory test (a change to a local-only app goes to done and merges onto its main) and a new e2e step.
- 2026-12-04: Weather and a story-style run panel (S4-Q55). `sky.ts` is a pure model of sun, moon, darkness and weather from the time (15-minute weather slots, blended), drawn as layers behind the window frame, with sunbeams and lamp pools in the room; `?weather=&hour=` overrides it. The run drawer is rebuilt around `lib/story.ts`, which turns a run's events and documents into rounds of steps (tested), with what needs the owner on top. An exhaustive routing test got a 30 s timeout, as it ran past 5 s under the full parallel check.
- 2026-12-03: The office fills the window (S4-Q47–Q48). The standard plan stays as it is and grows open-office annexes (up to 48 staff desks on an ultrawide) at the sides or along the front; phones get a tall plan. It switches live on resize. Routes, spots and desks are tested in the grown plans.
- 2026-12-03: Desks inside the rooms (S4-Q49). The annexes are gone; the standard plan's rooms stretch to the window (each axis mapped through the room edges, whole tiles), furniture stays anchored to its wall or the middle, and the team rooms fill with staff desks (about 10 at 1920 × 1080, up to 31 on an ultrawide).
- 2026-12-03: The office fills the whole window (S4-Q50): zoom first, then a floor sized in whole tiles to fit, so any window size gets its own stretched plan. Staff desks are on an aligned grid; sofas, shelves, cabinets, lamps, plants and racks fill spare floor in the rooms and hall.
- 2026-12-03: Rest areas (S4-Q51): game corner, TVs, arcades, foosball, ping-pong, drinks, aquarium, armchairs, coat stand and trophy case in the break room, reception, your office and the hall, placed as whole groups with their spots.
- 2026-12-04: First real run on the owner's Mac (real Claude CLI login, `SANDBOX=local`, the owner's GitHub account). Spec and design worked and the private repo was created. It found three git bugs, now fixed and tested against a local stand-in for GitHub (`workspace/git.test.ts`): the mirror's `main` wasn't updated after a merge (deploys exported the first commit); a rework after a squash merge conflicted with the merged pull request (the branch is now rebuilt on top of the merge, in the trusted mirror only); and `--force-with-lease` refused every push. Also fixed a date-dependent watchdog test that Turborepo's cache had been hiding.
- 2026-12-03: Office fixes (S4-Q53). Seated people get an 8px depth lift so they draw in front of sofas, armchairs and beanbags (tested on every sample plan). The hurry speed back to the desk is 2.6 tiles/s, not 4. The web app retries its snapshot every 5 s while the orchestrator is unreachable, reopens an event stream the browser closed, reloads on reconnect, and shows an offline notice on the floor.
- 2026-12-03: Animated TVs and a steady layout (S4-Q52). Every TV plays a looping game. Stretched plans come from one list of pinned slots per room, base layout (41 × 16) first; a slot shows only if it fits on that floor and every bigger one, so shrinking only removes things and growing only adds them (tested over every floor size). Rooms grow monotonically; staff desk ids and occupancy are stable.

- 2026-12-03: Office as the home page, with bigger, livelier people (S4-Q41–Q45).
  - `/` is the office, full screen with no header (S4-Q46). A bottom bar shows status and the latest message, and opens every dashboard feature as a panel (N, R, I, A, P, T, G, ?, M, F keys). Runs open in a drawer. The list view is `/dashboard`.
  - People are 20×24 chibis: they walk, type, blink, breathe, doze, think, raise a hand, cheer and drink coffee.
  - Idle agents wander to spots across the office by A* routes, chat when they meet, and hurry back when work arrives. This is pure, seeded and unit-tested (`nav.ts`, `behavior.ts`).
  - The e2e suite now drives a whole run from the office home page.

- 2026-12-03: Office restyled to a top-down pixel office like pixtuoid, at the owner's request (S3-Q39–Q40). All sprites are our own.
  - The window wall shows a skyline that follows the time of day, with a wall clock, usage TV, whiteboard, blueprint poster and a wall of fame.
  - Floors are textured per room and divided by glass partitions. The hall has a lounge.
  - Chibi agents sit at desks with name tags. They type when working, doze with a "Z" when idle, and show "?" or "!" when they need you or are stuck.
  - Monitors glow by tool: blue for editing, orange for the shell, cyan for reading.
  - Temp hires walk in and get their own desks. Gate folders sit on your desk with a halo.

- 2026-12-03: Slice 9 committed. All nine slices are done.
  - `tests/e2e`: Playwright 1.65.1 suite (3 tests, about 25 s):
    - Idea to deployed app through the dashboard, including a rework round at the spec gate.
    - The preview at the release gate and the deployed app both serve the page.
    - The office view, list view and replay.
    - No sideways scrolling at phone width.
  - Fixed: with `SANDBOX=local`, previews and deployed apps kept running after the orchestrator stopped. They are now stopped on shutdown.

- 2026-12-03: Slice 8 committed.
  - `packages/office`: pure office state from snapshots and events, room layout, time-lapse replay, and a PixiJS renderer.
  - Renderer features:
    - Rooms per stage, desks with live monitors, status lights and speech bubbles.
    - Folders that move between rooms and glow on your desk at a gate.
    - Break room and usage-reset countdown, usage TV, queue at reception, temp hires walking in and out.
    - Day/night tint, CI lamp, wall of fame, confetti on deploy.
    - Pan, zoom, follow an agent, jump to a room.
  - `/office` page: side panel for agents, folders and your desk, which links to the gate. Also a chime when a gate opens (off by default), 10x replay of finished runs, and a 2D kanban/list toggle.
  - Checked in the browser against fake agents: selection, gate link, list view and replay.

- 2026-12-03: Slice 7 committed.
  - Next.js 16 dashboard:
    - New-run form, run list, inbox (FR-019), team, deployed apps, live status from SSE.
    - Run page: pipeline stepper, pause/resume/stop, artifacts and live activity.
    - Gate review: rendered docs with per-block comments (FR-012), diff with AI review notes and per-line comments (FR-013), preview link (FR-014), tests/coverage/spend (FR-015).
  - Checked in the browser against a live orchestrator with fake agents: request changes, approve, deploy. Also checked phone width.
  - Web Dockerfile and compose service added.

- 2026-12-03: Slice 4 committed.
  - Runner image: Node 24, Claude Code 2.1.328, Playwright 1.65.1 with Chromium, uid 1000.
  - Orchestrator image, compose stack and VM setup guide in `deploy/README.md`.
  - Smoke-tested the real Docker sandbox with fake agents (`scripts/drive-run.mjs`): checks ran in runner containers, the preview served the app at the release gate, and the deployed app container served it after approval.
  - Fixed a Docker health probe that read the exit code before the check finished.

- 2026-12-03: Slices 2, 3, 5 and 6 committed.
  - Stage executor, agent invoker and verify runner.
  - Git mirror service, GitHub provider, Docker and local sandboxes, port allocator, preview and deploy services, encrypted project secrets.
  - Config, composition root and `main.ts`.
  - An end-to-end test takes a greenfield run through all three gates to a deployed app, with fake agents and real git and tests.
  - Smoke-tested the built server: `SANDBOX=local RUNTIME=fake node dist/main.js`.

- 2026-12-03 — Slice 1 committed: events API contracts, runtime parser/CLI runtime, roles + prompts, Drizzle schema and migration, PipelineEngine (XState), in-memory and pg-boss queues, roster, usage-limit state, watchdog, Fastify REST + SSE. 54 tests.

- 2026-12-03 — Branch `claude/factory-mvp` created. Probed the real `claude` CLI (v2.1.299) stream-json output; kept the sanitized auth-failure stream as a parser fixture.

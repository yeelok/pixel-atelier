# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [SemVer](https://semver.org/).

## [Unreleased]
### Added
- Runs panel: "Clear finished" hides done and failed runs (kept, with "Show cleared"; `POST /api/runs/clear`, `runs.cleared_at`). Inbox: "Clear all" (`DELETE /api/notifications`). FR-031, FR-032 (S4-Q59, 2026-12-04).
- Initial project scaffold and documentation structure (2026-12-02).
- Requirements discovery rounds 1–5: FR-001–FR-020, NFR-001–NFR-008 (2026-12-02).
- Research note on Claude subscription auth; ADR-0002 on auth and agent runtime, accepted (2026-12-03).
- Owner on Claude Pro (NFR-009). Office view concept doc; FR-021, FR-022 (2026-12-03).
- Office view decisions: pixel-art 2.5D, shared floor, fixed + temp hires, full polish, AI sprites; build order and sprite pipeline (2026-12-03).
- Architecture overview draft (C4 context/container/component, run lifecycle, event model, security, deployment, code layout); ADR-0003 factory tech stack (accepted 2026-12-03); NFR-010; Q-008 (2026-12-03).
- Owner feedback: factory source on private GitHub (NFR-011), homelab Nginx reverse proxy instead of Traefik (NFR-012), no dashboard login (NFR-010 withdrawn), dedicated Proxmox VM (NFR-004). ADR-0003 and architecture revised. Naming shortlist (2026-12-03).
- Project named **PixelAtelier**. Generated apps now go to hosted git (GitHub default, pluggable `GitProvider`) instead of Gitea. Direct random ports instead of reverse proxy entries. Q-009, Q-010 closed; Q-011 opened (2026-12-03).
- Git auth via owner-managed SSH keys on the VM, orchestrator-only (NFR-013); no GitHub App. Q-011 closed, Q-012 opened (2026-12-03).
- GitHub token for repo creation and PR open/merge via the API, orchestrator-only (NFR-014). Q-012 closed (2026-12-03).
- ADR-0003 accepted; git repository initialised with .gitignore, .editorconfig, .gitattributes and monorepo folder skeleton (2026-12-03).
- pnpm + Turborepo workspace: shared tsconfig (`@pixel-atelier/config`), ESLint (strict type-checked) + Prettier, Vitest, GitHub Actions CI; `@pixel-atelier/events` with zod schemas for all event types and tests (2026-12-03).
- Orchestrator core (`apps/orchestrator`): Drizzle schema + migration, XState run machine and `PipelineEngine` (gates, rework loops, pause/resume/stop, restart recovery), in-memory and pg-boss job queues, agent roster, global usage-limit handling, watchdog (FR-018), Fastify REST API and SSE event stream (FR-022). ADR-0004 (2026-12-03).
- `@pixel-atelier/runtime`: Claude Code CLI runtime with stream-json parser, auth policy (no API key in subscription mode), local and fake launchers (2026-12-03).
- `@pixel-atelier/roles`: role system prompts, stage prompts, agent file conventions and the `pixel-atelier.json` app manifest (2026-12-03).
- Orchestrator stage executor: agent invocation with live activity events, install/test/build verification, CI result, code review with rework, preview before the release gate, merge (GitHub PR or fast-forward), deploy and QA acceptance check. ADR-0005 (2026-12-03).
- Trusted git mirror per project, GitHub `GitProvider` (repo create, PR open/merge), Docker sandbox (non-root runner, dropped capabilities) and local dev sandbox, port allocator, preview and deploy services, AES-GCM project secrets with REST routes (2026-12-03).
- Web dashboard (`apps/web`, Next.js 16 + Tailwind 4):
  - Submit work, see runs, inbox, team and deployed apps live over SSE.
  - Run page with pipeline stepper, controls, artifacts and activity.
  - Gate reviews with inline comments on docs and diffs, AI review notes, preview link, and tests/coverage/spend.
  - Web Dockerfile and compose service.
  (2026-12-03)
- Office view (`packages/office`, `/office`):
  - PixiJS 2.5D floor driven by events: agents at desks with bubbles and monitors, folders moving between rooms, gate folders on your desk, break room and countdown, usage TV, temp hires, day/night, wall of fame.
  - Side panel, follow and jump-to-room, 10x replay, optional chime, and a 2D list view.
  - ADR-0006.
  (2026-12-03)
- The office view is now top-down pixel art in the style of pixtuoid, with original sprites, a pixel font, a window wall that follows the time of day, and monitor glow by tool. FR-021 and ADR-0006 updated (2026-12-03).
- The office is the home page (FR-023), full screen with no header bar, and a pixtuoid-style bottom bar: live status, a message ticker, and panels for new run, runs, inbox, apps, team, log and help, with one-key shortcuts. Runs and gate reviews open in a drawer over the floor. The old dashboard moved to `/dashboard` (the list view), with a pipeline board. `/office` redirects to `/` (2026-12-03).
- The office fills the browser: on wider or taller screens the standard floor plan's rooms stretch in place (same order and positions), and the team rooms fill with extra desks and background staff. Phones get a tall plan. It adjusts live on resize (S4-Q47–Q49, 2026-12-03). This replaces the open-office annexes added earlier the same day.
- The office now reaches the edges of the window: the floor is sized from the window at the chosen zoom. Staff desks sit on an even grid lined up with each team's desk, and spare floor gets sofas, shelves, filing cabinets, floor lamps, plants and extra server racks (S4-Q50, 2026-12-03).
- The TVs play a little looping game, and resizing the window is steady: the layout at a 2000 × 1006 window is the base, smaller windows show only what still fits and bigger ones add more, so nothing appears while shrinking or vanishes while growing. Rooms never shrink as the window grows and staff keep their desks (S4-Q52, 2026-12-03).
- Fewer reviews, with evidence (S4-Q57, ADR-0007, 2026-12-04):
  - Gates now ask the owner only when it matters (FR-027). The PM, Architect and Reviewer say whether the owner should decide and why, and factory rules also ask on a big spec, plan or change, high risk, a criterion not checked automatically, or a gate already sent back. Gates that approve themselves are recorded as such; Settings can make any gate "always ask".
  - QA evidence (FR-028): QA writes browser and HTTP checks per acceptance criterion, and the orchestrator runs them in headless Chromium (playwright-core), held to the app's origin, against the preview and again against the live app. The release gate and a finished run's report show each step, its response and screenshots (click to enlarge); code changes are behind "Show code changes". This replaces the QA acceptance agent after deploy.
  - Settings (S, and in the list view, `GET/PUT /api/settings`): the AI model per stage (FR-026), the gate policies, and coding rules.
  - No comments (FR-029): on by default for generated apps. Agents are told, the review stage scans the diff and sends comments back with file and line, and the Reviewer flags any it sees.
- Delete a project (FR-025, `DELETE /api/projects/:id`, `project.deleted` event): from the Projects panel, after a confirmation saying its runs, history, previews and evidence go, its app stops, and its GitHub repository stays. Refused while a run is in progress (2026-12-04).
- Projects (FR-024, S4-Q56): a Projects panel (P, and in the list view) lists your projects with where the code lives, their runs and the live app, and adds one by name with an optional existing repository (`POST /api/projects`, `project.created` event). New run's "Change an app" picks a project from a list, or another repository. A project with no code yet is built as a new app in that project; an app kept only in the factory (built before GitHub was set up) can now be changed from its local copy, and gets a GitHub repository on its next run when GitHub is set up. Projects report `hasCode` (2026-12-04).
- Office weather and light: the sun and moon (with its real phase) cross the window wall, with stars, drifting clouds and the weather (clear, cloudy, rain, storm with lightning, snow in winter, fog), the same for everyone and changing every 15 minutes. Sunbeams fall through the panes onto the floor, heavy weather dims the office and lamps glow at night. `?weather=…&hour=…` forces a sky. Research note on how pixtuoid does it (S4-Q55, 2026-12-04).
- The run panel tells the run as a story: rounds newest first, each saying why the run went back; steps with who worked, how long, how it ended and a one-line result, opening to their documents and activity; what needs you at the top, with preview and pull request links. Runs now carry their pull request link (S4-Q55, 2026-12-04).
- Rest areas: TVs, a game corner with beanbags, arcade machines, foosball, ping-pong, a drinks machine, an aquarium, armchairs, a coat stand and a trophy case in the break room, reception, your office and the hall, each with spots people use (S4-Q51, 2026-12-03).
- Bigger chibi people (20×24) with a four-frame walk, typing, blinking, breathing, dozing, thinking, a raised hand, cheering and coffee. Idle agents wander to the coffee machine, cooler, sofa, lounge and other spots along A* routes through doorways, chat when they meet, and hurry back when work arrives (`nav.ts`, `behavior.ts`). Research note on how pixtuoid does it (2026-12-03).
- Playwright e2e suite (`tests/e2e`, `pnpm e2e`) and an `e2e` CI job: a run through all gates with a rework round, deploy, the office view and phone width (2026-12-03).
- `images/factory-runner` Dockerfile, orchestrator Dockerfile, `deploy/compose.yaml` with `.env.example`, and a VM setup guide. The orchestrator creates its Docker networks on start (2026-12-03).
- Owner gate comments now reach agents as file:line (diffs) or quoted lines (docs) (2026-12-03).
- Orchestrator config from env (`*_FILE` secrets), composition root, `main.ts`, PGlite dev database, fake agents that build a demo app (2026-12-03).
- `@pixel-atelier/events`: REST contracts and new event types; event ids are now monotonic ULIDs (2026-12-03).

### Changed
- Deploy: QA no longer checks the app again once it is live; Deploy ends when the app is up and answers its health check, and the run report links the deployed app and shows QA's evidence from the preview (S4-Q63, 2026-12-05).
- Office: the camera is fixed and always shows the whole floor. The Room, Follow and Fit controls and the F key are gone, and dragging, swiping, scrolling and pinching no longer pan or zoom it. The Team panel selects a person instead of following them (S4-Q60, 2026-12-04).

### Fixed
- Deploy: a copy of the app left running by an earlier factory process is stopped before the new copy starts, so the health check and QA no longer test the old app; another program on the port fails the start with its pid. QA shows "Checking the live app" while it checks the deployed app (S4-Q62, 2026-12-05).
- Office: a TV plays its game only while someone sits or stands at it, and is off otherwise (S4-Q61, 2026-12-04).
- Phones: the office's room and follow menus are narrower ("Room…", "Follow…", an icon for Fit) so they no longer cover the Shipped sign, and the gate option reads "When it matters" so it is not cut off (2026-12-04).
- A run page answered "internal error": the local database (PGlite) had seven unreadable documents after restarts overlapped with an orchestrator stuck shutting down (an open live-update stream kept the server from closing). The orchestrator now closes live streams on shutdown, exits after 15 s if shutdown hangs, holds a lock on its PGlite folder (a second process waits, then refuses), and logs every request that fails with a 500. The Apps panel is merged into Projects, and an app's status now means its address answers (S4-Q59, 2026-12-04).
- Deployed apps that stopped (on a Mac running apps as local processes, every orchestrator restart stops them) were still shown as live. The Deployed apps panel now says whether each app answers and has a Relaunch button; the factory also relaunches stopped apps when it starts. `GET /api/projects/:id/app`, `POST /api/projects/:id/app/relaunch`. FR-030 (S4-Q58, 2026-12-04).
- Claude token: the factory reads `claude_oauth_token` again before every agent run, so a new `claude setup-token` token works on Resume without restarting the factory. A missing file still stops startup; an empty or unreadable one pauses the run with a plain message (2026-12-04).
- Deploy: merging the run's pull request no longer pauses when GitHub answers "Base branch was modified" (seen on the "Hello page" run, 2026-12-03 18:30). The merge fetches the pull request again and retries up to three more times with a short backoff. If GitHub reports a merge conflict, the factory merges the latest default branch into the run branch in its own mirror, pushes it and tries once more. When the same lines changed on both sides, the run pauses with the pull request link and asks you to resolve and merge it on GitHub. Resume then deploys the merged code instead of opening a new pull request (2026-12-04).
- Claude auth: when the `claude` CLI isn't logged in or its OAuth session expired, the run pauses with "Claude is not logged in on the factory: run `claude` and log in … then Resume" instead of the raw CLI error. The CLI's own text goes to the log. The runtime now also trusts the CLI's `authentication_failed` marker and recognises `loggedIn: false` and expired-login wording. Missing Claude credentials pause the run at once instead of crashing the stage five times (2026-12-04).
- The local dev sandbox now stops its preview and app processes when the orchestrator shuts down (2026-12-03).
- GitHub merges: after a pull request was merged, the factory's copy of the default branch stayed at the first commit, so the deploy shipped an empty app (seen as an `npm ci` failure) and a second run on the project would have started from it. A rework after a squash merge (e.g. a failed deploy) no longer opens a pull request that conflicts with the first one, and run branches are force-pushed plainly, since `--force-with-lease` refused every push from a mirror. A watchdog test no longer depends on the date (2026-12-04).
- Office: background staff no longer light their desks with a green monitor glow, which looked like a status and cluttered the floor at night; only named agents glow, by tool (S4-Q54, 2026-12-04).
- Office: people sitting on sofas, armchairs and beanbags are drawn in front of them; the walk back to work is a brisk walk instead of a run; when the orchestrator is unreachable the floor says so, and once it is back the page reloads the team and reopens the live stream (it used to stay empty and offline until a reload) (S4-Q53, 2026-12-03).
- Docs consistency: architecture overview no longer mentions Gitea for the orchestrator; run lifecycle gains a terminal **Failed** state (owner stops a paused run) to match the `Stage` enum; FR-022 confirmed via ADR-0003; vision goals/non-goals/metrics tracked as Q-013 (2026-12-03).

# 0003. Factory tech stack

- Status: Accepted (2026-12-03)
- Date: 2026-12-03 (revised same day after owner feedback: GitHub for factory and generated apps, direct ports instead of a proxy, no login, Proxmox VM)
- Related: NFR-006, ADR-0002, [architecture overview](../architecture/overview.md)
- As built (2026-12-08), where the code differs from the table below:
  - Office view: plain PixiJS 8 without `@pixi/react`, and no sprite manifest: the art is text pixel grids in code ([ADR-0006](0006-office-renderer.md)).
  - Dashboard: shadcn/ui in spirit only, a few Tailwind components in `components/ui.tsx` ([progress.md](../progress.md)).
  - Factory deploy: on the VM the orchestrator and dashboard run as systemd user services and only Postgres runs in compose; agents run on the VM and apps from their own `Dockerfile` or `compose.yaml` ([ADR-0009](0009-agents-on-the-factory-vm.md), [ADR-0010](0010-compose-apps.md)).
  - GitHub token: there is no expiry warning yet.

## Context
PixelAtelier itself (not the apps it generates) must be built in TypeScript (NFR-006). It runs as a single-user service in a dedicated VM on the owner's Proxmox host (NFR-004), LAN-only, no login (NFR-008). The factory's own source lives in a private GitHub repo (NFR-011). Generated apps go to hosted git (GitHub by default, NFR-003). Previews and apps are reached directly by port, with no proxy (NFR-012). It drives Claude Code CLI agents in per-run Docker containers (ADR-0002, NFR-007). It must survive restarts and queue work across Pro usage windows (NFR-005, NFR-009). It also needs a real-time event feed (FR-022) and a pixel-art 2.5D office view (FR-021).

Versions below are the expected current majors. Pin exact versions when scaffolding.

## Options considered

### Repo layout
1. **pnpm workspaces + Turborepo monorepo**: one repo, shared types between dashboard and orchestrator, cached builds.
2. Separate repos: more overhead, and the shared event schemas drift.

### Dashboard
1. **Next.js (App Router) + React + Tailwind + shadcn/ui**: matches NFR-006, mature, good for forms, doc rendering and diffs.
2. Vite React SPA: lighter, but NFR-006 already names Next.js.

### Orchestrator / API
1. **Node.js LTS + Fastify**, as a separate long-running service: owns the pipeline, containers and the event stream. Never runs inside Next.js request handlers.
2. Next.js API routes only: no good fit for long-running jobs, subprocesses and Docker control.

### Persistence and job queue
1. **PostgreSQL + Drizzle ORM + pg-boss**: one database for state *and* a durable queue, with scheduled jobs (resume at usage-window reset), retries and singleton jobs (enforce concurrency = 1 on Pro).
2. SQLite + a custom queue: lighter, but we'd hand-roll scheduling and locking.
3. Redis + BullMQ: an extra service for a single-user app.

### Real-time to the browser
1. **Server-Sent Events (SSE)** for the event stream, plus REST (JSON, zod-validated) for commands: one-way push is all the office needs. SSE auto-reconnects and is simple behind a proxy.
2. WebSockets: two-way, but more moving parts and nothing extra gained.

### Pipeline state
1. **Explicit state machine in code (XState v5)**, with state persisted in Postgres: gates, pauses and rejections are easy to reason about and can be visualized.
2. Ad-hoc status fields: quick, but buggy once pause, resume and reject loops appear.

### Containers
1. **Docker Engine controlled through the Docker API (dockerode)** from the orchestrator. One container per run from a `factory-runner` image (Node, git, Claude Code CLI, Playwright browsers). No Docker socket inside runner containers.
2. Podman, Kubernetes: overkill for one VM.

### Source control
- **PixelAtelier's own code:** private **GitHub** repo, with **GitHub Actions** for its CI (lint, typecheck, unit tests, image build) (NFR-011).
- **Generated apps:** pushed to a **hosted git service** behind a `GitProvider` interface (NFR-003):
  - **GitHub** is the default adapter (REST API via Octokit: create repo, branch, pull request, merge).
  - **Bitbucket** and others can be added as further adapters.
  - **Auth: SSH keys per git service** on the VM, set up by the owner; no GitHub App (NFR-013). Keys are mounted read-only into the **orchestrator only**:
    - runners commit into their workspace volume
    - the orchestrator's Git service pushes and pulls over SSH from that workspace
    - agents never see a key
  - **Repo creation and pull requests** use the GitHub REST API (Octokit) with an **owner-created GitHub token**, held by the orchestrator only (NFR-014). SSH stays the git transport.
    - Suggested token: fine-grained, **All repositories** (so repos PixelAtelier creates later are covered), with permissions:
      - Administration: read/write (create repos)
      - Contents: read/write
      - Pull requests: read/write
      - Metadata: read
    - Check when creating it that fine-grained tokens can create repos under your account. If not, use a classic token with `repo` scope.
    - Set an expiry, and the orchestrator warns before it lapses.
  - Not chosen: the GitHub MCP server for agents. It still needs a token, would expose that token to agents, and would spend Pro usage on fixed steps. It may be added later as a **read-only** context tool.
  - The factory's own build/test loop runs in the runner, so the generated repo's CI (e.g. GitHub Actions) is optional.
- Rejected: self-hosted Gitea. The owner prefers hosted services.

### Ingress, previews and deploy
- **Direct ports on the factory VM, no reverse proxy entries** (NFR-012, owner decision):
  - the dashboard listens on a fixed port (e.g. `:3000`)
  - each preview and deployed app gets a **random free port** from a reserved range (e.g. 41000–41999), recorded in Postgres so deployed apps keep their port across restarts
  - URLs look like `http://<factory-vm-ip>:<port>` and are shown in the dashboard
- Rejected: Traefik/Caddy inside the VM, or automating the homelab Nginx proxy. Not needed for home-network use.
- Apps deploy as **Docker Compose** projects inside the factory VM.

### Office view renderer
1. **PixiJS v8 via `@pixi/react`**: fast WebGL 2D sprites, good for isometric pixel-art, embeds in React. Text, panels and controls stay in React, and Pixi draws the floor.
2. Phaser: a full game engine, so more than we need and it fits less well with React.
3. Plain Canvas / CSS: too much hand-rolled work at "full polish" level.

### Testing and quality
**Vitest** (unit), **Playwright** (dashboard E2E plus generated-app tests in runners), **ESLint + Prettier**, **zod** for all event and API contracts, and strict TypeScript.

## Decision
Adopt option 1 in every section:

| Concern | Choice |
|---|---|
| Language | TypeScript (strict), Node.js LTS |
| Repo | pnpm workspaces + Turborepo monorepo |
| Dashboard | Next.js (App Router), React, Tailwind, shadcn/ui |
| Office view | PixiJS v8 + `@pixi/react`, sprite manifest-driven (ADR-0006 proposes plain PixiJS instead) |
| Orchestrator | Fastify service, XState v5 pipeline machine |
| Data + queue | PostgreSQL, Drizzle ORM, pg-boss |
| Real-time | SSE event stream; REST commands; zod schemas shared in `packages/events` |
| Agent runtime | Claude Code CLI in runner containers (ADR-0002), behind `ModelRuntime` |
| Containers | Docker Engine via dockerode; `factory-runner` image |
| Source control | PixelAtelier: private GitHub + Actions · Generated apps: `GitProvider` (GitHub default, Bitbucket etc. pluggable) |
| Ingress / previews | No proxy: direct `http://<vm-ip>:<port>`, random ports from a reserved range |
| App deploy | Docker Compose per app inside the factory VM |
| Tests | Vitest, Playwright |
| Factory deploy | Single `docker compose` stack in a dedicated Proxmox VM (Ubuntu Server LTS or Debian, Docker Engine) |

## Consequences
- One language and one repo. Event types are shared end to end, so the office, the list view and the orchestrator can't drift apart.
- Postgres + pg-boss gives durable queueing and "resume at hh:mm" for usage limits with no extra service.
- Hardware is ample (Ryzen 9 9955HX, 96 GB host RAM, x86-64, so no multi-arch builds are needed). **Suggested VM:** 8 vCPU, 32 GB RAM, 250 GB disk (SSD), CPU type `host`, Docker Engine installed directly in the VM (not LXC). That leaves room for temp hires (concurrency > 1) and several previews. Take Proxmox snapshots before upgrades.
- The orchestrator holds Docker API access, which is effectively root on the host. It must never run untrusted code itself. Only runner containers do.
- No DNS or proxy setup is needed. URLs are IP:port, so bookmarks change if the VM's IP changes. Give the VM a DHCP reservation/static IP.
- Generated code leaves the house (it's pushed to GitHub/Bitbucket). The git token is scoped to the factory's repos only (Q-011).
- No dashboard login (owner decision): anyone on the LAN can approve gates and deploy. Acceptable for a trusted home network. Revisit if the dashboard is ever exposed.

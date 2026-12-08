# PixelAtelier — Architecture Overview

_Status: Draft · Last updated: 2026-12-08 · Decisions: [ADR-0002](../adr/0002-claude-auth-and-agent-runtime.md) (accepted), [ADR-0003](../adr/0003-factory-tech-stack.md) (accepted)_

Format: [C4 model](https://c4model.com/) (Context → Container → Component), with diagrams in Mermaid.

---

## 1. System context (C4 level 1)

```mermaid
flowchart LR
    owner([Owner<br/>single user, on home LAN])
    factory[[PixelAtelier<br/>dedicated Proxmox VM]]
    claude[(Anthropic / Claude<br/>via Claude Code CLI,<br/>Pro subscription)]
    pkg[(Public package registries<br/>npm, Docker Hub, etc.)]
    git[(Hosted git: GitHub default,<br/>Bitbucket etc. pluggable<br/>generated + existing app repos)]
    github[(GitHub private repo<br/>PixelAtelier's own source + CI)]

    owner -- "submit ideas/tickets,<br/>watch office, approve gates" --> factory
    factory -- "agent prompts & tool loops" --> claude
    factory -- "install dependencies" --> pkg
    factory -- "clone, push branches,<br/>open & merge PRs" --> git
    factory -- "dashboard :3000, previews & apps<br/>http://vm-ip:random-port" --> owner
    github -. "deploy factory releases" .-> factory
```

- **Only outbound internet:** the Claude API (through the CLI), package registries and the git service. Nothing listens on the internet (NFR-008).
- **One user**, so there is no tenancy and no login (NFR-001; NFR-010 withdrawn).
- **PixelAtelier's own code** lives in a private GitHub repo (NFR-011). **Generated apps** are pushed to GitHub by default, or another hosted git service via a pluggable provider (NFR-003).
- **No reverse proxy:** everything is reached directly at `http://<vm-ip>:<port>` on the home network (NFR-012).

---

## 2. Containers (C4 level 2)

All of these run in a dedicated Proxmox VM as one `docker compose` stack, plus per-run containers that start and stop dynamically. There is no reverse proxy: the dashboard has a fixed port, and previews and apps get random ports (NFR-012).

```mermaid
flowchart TB
    subgraph browser[Owner's browser · LAN]
        ui[Dashboard<br/>Next.js + React]
        office[Office view<br/>PixiJS top-down pixel art]
        ui --- office
    end

    gitsvc[(Hosted git<br/>GitHub / Bitbucket)]

    subgraph host[Factory VM · Docker]
        web[web<br/>Next.js server]
        orch[orchestrator<br/>Fastify + XState + pg-boss]
        db[(PostgreSQL<br/>state, events, queue)]
        subgraph runs[Per-run containers · created on demand]
            runner1[factory-runner<br/>Claude Code CLI, node, git, Playwright]
            preview1[preview-RUN_ID<br/>app under review]
        end
        apps[Deployed apps<br/>docker compose per app]
    end

    ui -- ":3000" --> web
    ui -- ":random port" --> preview1
    ui -- ":random port" --> apps
    web -- "REST commands" --> orch
    web -- "SSE event stream" --> orch
    orch --- db
    orch -- "Docker API (dockerode)" --> runner1
    orch -- "Docker API" --> preview1
    orch -- "Docker API" --> apps
    runner1 -- "git commit (workspace volume)" --> orch
    orch -- "git push/pull over SSH<br/>keys on VM, orchestrator only" --> gitsvc
    orch -- "REST API with token:<br/>create repo, open & merge PR" --> gitsvc
    runner1 -- "stream-json stdout" --> orch
```

| Container | Responsibility | Key reqs |
|---|---|---|
| **web** | Dashboard UI: submit work, gate views (rendered docs, diffs, preview link, test & usage summary), inbox, list/kanban view, office view. Stateless; proxies to the orchestrator. | FR-009, FR-012–015, FR-019, FR-021 |
| **orchestrator** | Pipeline state machine, job queue, concurrency control, runner lifecycle, event bus, stuck detection, usage-limit pause/resume, git (`GitProvider`) + deploy integration. **The only component with Docker access.** | FR-001–008, FR-016, FR-018, FR-022, NFR-005, NFR-009 |
| **PostgreSQL** | Projects, runs, stages, gates, artifacts metadata, append-only event log, pg-boss queue tables. | — |
| **Hosted git** (external) | GitHub by default, Bitbucket etc. via `GitProvider` adapters. Repos for generated and existing apps; a branch and pull request per run, merged after the release gate. | NFR-003, FR-002 |
| **Port allocator** (in orchestrator) | Dashboard on a fixed port. Previews and apps get a random free port from a reserved range (41000–41999); app ports persist across restarts. No proxy or DNS. | FR-014, FR-007, NFR-012 |
| **factory-runner** (per run/stage) | Isolated workspace. Runs `claude -p --output-format stream-json` with a role prompt, plus build/test tools. No Docker socket, no host mounts except its own workspace volume. | NFR-007, ADR-0002 |
| **preview-&lt;run&gt;** | The generated app running for the release gate. Destroyed after approve/reject. | FR-014 |
| **Deployed apps** | Approved apps as compose projects, reached at `http://<vm-ip>:<port>`. | FR-007 |

---

## 3. Orchestrator components (C4 level 3)

```mermaid
flowchart LR
    api[HTTP API<br/>REST + SSE]
    pipe[Pipeline engine<br/>XState machine per run]
    sched[Scheduler<br/>pg-boss queue,<br/>concurrency = 1 on Pro]
    rt[ModelRuntime<br/>cli-subscription · api-key]
    rm[Runner manager<br/>dockerode]
    parse[Stream parser<br/>stream-json → domain events]
    watch[Watchdog<br/>stuck & usage-limit detection]
    bus[Event bus<br/>persist + fan-out]
    gitp[GitProvider<br/>GitHub default · Bitbucket…]
    deploy[Deploy service<br/>compose + random port allocation]
    roles[Role library<br/>role and stage prompts,<br/>file conventions]

    api --> pipe
    pipe --> sched
    sched --> rt
    rt --> rm
    rm --> parse
    parse --> bus
    parse --> watch
    watch --> pipe
    pipe --> gitp
    pipe --> deploy
    roles --> rt
    pipe --> bus
    bus --> api
```

- **Pipeline engine:** one XState machine per run (§4), persisted after every transition so a restart resumes exactly where it stopped.
- **Scheduler:** pg-boss jobs per stage step. A singleton or concurrency key enforces NFR-009 (default 1 active agent). The limit is configurable, and temp hires appear in the office when it is > 1.
- **ModelRuntime:** the ADR-0002 abstraction. `cli-subscription` injects `CLAUDE_CODE_OAUTH_TOKEN` and makes sure `ANTHROPIC_API_KEY` is **absent**. `api-key` is the paid fallback: the same CLI with `ANTHROPIC_API_KEY`, not the Agent SDK (ADR-0004). `fake` runs scripted agents for tests and demos.
- **Role library** (`packages/roles`): a system prompt and turn budget per role (PM, Architect, Engineer, QA, Reviewer, DevOps), passed with `--append-system-prompt`, plus a task prompt per stage and the files agents hand back. Nothing is mounted into the workspace, so a generated repo keeps its own `CLAUDE.md`.
- **Watchdog:** implements FR-018:
  - same failure signature 5× → pause
  - no progress (no new commit, test-result change or file edit) for 30 min → pause (ADR-0004)
  - usage-limit error from the CLI → pause, then schedule a resume at the reset time
- **Event bus:** every domain event is written to an append-only `events` table, then fanned out over SSE. The office replays from this table (time-lapse) and can be driven by recorded fixtures in tests.

---

## 4. Run lifecycle

```mermaid
stateDiagram-v2
    [*] --> Queued
    Queued --> Spec
    Spec --> Questions : PM has questions
    Questions --> Spec : owner answers
    Spec --> GateSpec : spec + acceptance criteria ready
    GateSpec --> Spec : rejected / comments
    GateSpec --> Design : approved
    Design --> GateDesign : architecture, stack, task plan ready
    GateDesign --> Design : rejected / comments
    GateDesign --> Build : approved
    Build --> Review : all tests green
    Review --> Build : review findings / CI red
    Review --> GateRelease : CI green, preview up
    GateRelease --> Build : rejected / comments
    GateRelease --> Deploy : approved
    Deploy --> Done : healthy + acceptance criteria verified
    Deploy --> Build : deploy/health failure

    Spec --> Paused
    Design --> Paused
    Build --> Paused
    Review --> Paused
    Deploy --> Paused
    Paused --> Queued : resume (owner click or usage window reset)
    Paused --> Failed : owner stops the run

    Done --> [*]
    Failed --> [*]
```

- **Greenfield (FR-001)** creates a new private repo on the git service (GitHub by default) at Design. **Feature on an existing repo (FR-002)** clones the owner's existing GitHub/Bitbucket repo and works on a branch, and Spec is scoped to the ticket.
- **Questions** (FR-033, ADR-0011): before writing the spec, the PM may ask the owner short multiple-choice questions with a recommended option and a picture; on a new app it always does. The PM runs again with the answers. At most 3 rounds.
- **Build** is the "until green" loop (FR-016): Engineer and QA agents iterate inside the runner until tests pass, bounded only by the watchdog (FR-018).
- **Done** requires the spec's acceptance criteria to be checked off with evidence: test names, screenshots (FR-020).
- Gate rejections carry the owner's inline comments back into the stage prompt.
- Gates ask the owner only when it matters (FR-027, ADR-0007): an `auto` gate approves itself unless the stage's agent or a factory rule says a human should decide. Review runs QA's plan in the orchestrator's headless Chromium against the preview; Deploy does not run it again, since the live app is the same verified build (S4-Q63). The screenshots and responses are the evidence the owner reviews (FR-028).
- **Failed** is terminal: the owner stopped a paused run instead of resuming it. It raises a "run failed" notification (FR-019).

---

## 5. Event model (FR-022)

All events share a zod-validated envelope in `packages/events`:

```ts
type FactoryEvent = {
  id: string;            // ULID, sortable
  ts: string;            // ISO time
  runId?: string;
  projectId?: string;
  agentId?: string;      // "pm" | "architect" | "engineer" | "qa" | "reviewer" | "devops" | "temp-engineer-1"...
  type: EventType;
  data: unknown;         // typed per EventType
};
```

| Event type | Emitted when | Office view reacts by |
|---|---|---|
| `project.created` / `project.deleted` | Project added / deleted | — |
| `run.created` / `run.stage_changed` | Run queued / moves stage | Folder appears at reception / is carried to the next zone |
| `questions.asked` / `questions.answered` | The PM asks the owner (FR-033) / the owner answers | Folder waits on your desk, like a gate |
| `agent.status_changed` | working · thinking · waiting · stuck · idle · on_break | Status light, pose, walk to break room |
| `agent.tool_used` | CLI emits a tool call (Edit, Bash, Read…) | Speech bubble ("Editing page.tsx"), monitor content |
| `agent.output` | Text/terminal chunks (throttled) | Desk monitor scroll |
| `tests.result` / `ci.result` | Test run finishes | QA lab lamp green/red, celebrate/frustrated pose |
| `gate.opened` / `gate.decided` | Gate ready / approved or rejected | Glowing folder on your desk, inbox badge |
| `usage.limit_hit` / `usage.resumed` | CLI reports limit / resume fires | Everyone to the break room, wall-clock countdown |
| `usage.snapshot` | Plan usage figure (schema only: nothing emits it yet) | Usage meter TV shows the percentage |
| `agent.hired` / `agent.released` | Concurrency > 1 spawns a temp engineer | Temp hire walks in / leaves |
| `deploy.succeeded` | App healthy | Entry added to the wall of fame, confetti |
| `run.usage_updated`, `artifact.created`, `notification.created`, `preview.ready` | Run spend so far, a new document, an inbox message, the preview is up | Dashboard only |

---

## 6. Security model

> **The factory VM runs agents on the VM itself** (`SANDBOX=host`, [ADR-0009](../adr/0009-agents-on-the-factory-vm.md)), not in runner containers. There, agents can reach the credentials and Docker, and Claude's auto mode is the guard; the table below describes the isolated `SANDBOX=docker` setup.

| Threat | Mitigation |
|---|---|
| Generated or third-party code escaping to the host | Runner containers: non-root user, no Docker socket, no host mounts except their own workspace volume, CPU/memory limits, read-only role files. |
| Git credential misuse | SSH keys per git service live on the VM (owner-managed, NFR-013) and are mounted read-only into the orchestrator only. Runners commit locally and the orchestrator pushes, so agents never see a key. Use a dedicated key per service, ideally a deploy key or a machine user limited to PixelAtelier's repos. The GitHub API token (NFR-014) gets the same treatment: orchestrator only, read from a file on the VM, expiry monitored. |
| Agent reading other projects' secrets | Secrets stored encrypted in Postgres and injected per project only into that project's runner/preview/app containers. |
| Subscription token leakage | `CLAUDE_CODE_OAUTH_TOKEN` is read from a file before each run and injected only into the agent's environment, never logged. An expired or missing login pauses the run with a notice. Not built yet: redacting secrets from agent output, and an early warning before the token expires. |
| Accidental API billing | The runtime hard-fails if `ANTHROPIC_API_KEY` is present in `cli-subscription` mode. |
| Someone else on the LAN approving deploys | **Accepted risk**: owner chose no login (NFR-010 withdrawn). LAN-only exposure (NFR-008). Revisit if the dashboard is ever exposed beyond the LAN. |
| Orchestrator compromise = host root | The orchestrator never executes generated code itself, keeps a minimal dependency set, and is not reachable from runner networks. |
| Runner network abuse | Runners on their own Docker bridge network (`pixel-atelier-agents`), apart from the apps' network. It still has open internet egress: an allow-list egress proxy (Anthropic, package registries, the git service) is later hardening. |

---

## 7. Deployment view

```mermaid
flowchart TB
    subgraph lan[Home LAN]
        laptop[Owner laptop / phone<br/>browser]
        subgraph pve[Proxmox host · Ryzen 9 9955HX · 96 GB]
            subgraph vm[Factory VM · Ubuntu/Debian · Docker Engine<br/>suggested 8 vCPU · 32 GB · 250 GB SSD]
                compose[[factory compose stack:<br/>web · orchestrator · postgres]]
                dyn[[dynamic: runners · previews · deployed apps]]
                vol[(Volumes:<br/>pg data · workspaces · apps)]
            end
            other[Other homelab VMs/LXCs]
        end
    end
    gh[(GitHub<br/>PixelAtelier repo + Actions<br/>generated app repos)]
    laptop -- "http://vm-ip:port" --> vm
    vm -- "push / PRs" --> gh
    compose --- vol
    dyn --- vol
    gh -. "pull release images / git pull" .-> vm
```

- **Backups:**
  - Proxmox VM backups/snapshots (e.g. to Proxmox Backup Server)
  - nightly `pg_dump` inside the VM
  - PixelAtelier's source and all generated app repos are safe on GitHub/Bitbucket
- **Networking:** give the VM a DHCP reservation/static IP so `http://<vm-ip>:<port>` URLs stay stable.
- **VM sizing (suggested):** 8 vCPU (CPU type `host`), 32 GB RAM, 250 GB SSD-backed disk, Docker Engine in the VM (not LXC, so container nesting and isolation stay simple). x86-64, so no multi-arch images are needed.
- **Updating the factory:** GitHub Actions builds and tests. The VM runs `git pull && pnpm install && pnpm build` and restarts its systemd services ([deploy/README.md](../../deploy/README.md)).
- **As built (ADR-0009):** the orchestrator and dashboard run on the VM as systemd user services, Postgres in a container, and previews and apps from each app's own `Dockerfile`, or its `compose.yaml` (ADR-0010). The diagram's compose stack is the `SANDBOX=docker` alternative.

---

## 8. Code layout

```
.
├── apps/
│   ├── web/                 # Next.js dashboard (incl. office view)
│   └── orchestrator/        # Fastify service, pipeline, scheduler, runners
├── packages/
│   ├── events/              # zod event + API schemas (shared)
│   ├── office/              # PixiJS office renderer (pure, driven by events)
│   ├── runtime/             # ModelRuntime: Claude Code CLI (subscription or API key), fake
│   ├── git/                 # GitProvider: GitHub (only adapter so far)
│   ├── roles/               # Agent role and stage prompts, file conventions, app manifest
│   └── config/              # Shared tsconfig (ESLint and Prettier config are at the root)
├── images/
│   └── factory-runner/      # Dockerfile for runner containers
├── assets/
│   └── sprites/             # Empty: reserved for generated sprites (Q-007); art is in packages/office
├── deploy/
│   ├── vm/                  # Factory VM: install script, systemd units, Postgres compose (ADR-0009)
│   └── compose.yaml         # All-in-containers stack (SANDBOX=docker)
├── .github/
│   └── workflows/           # Factory CI (lint, typecheck, test, build)
├── docs/                    # (this folder)
└── tests/
    └── e2e/                 # Playwright tests of the whole factory
```

---

## 9. Requirement traceability

| Requirement | Where it lives |
|---|---|
| FR-001, FR-002 | Pipeline engine (greenfield vs existing-repo branch), Git service |
| FR-003–FR-007 | Pipeline stages + role library + runner/deploy services |
| FR-008, FR-012–FR-015 | Gate states (§4), web gate views |
| FR-009, FR-019 | web dashboard, inbox via `gate.*` events |
| FR-010, FR-011 | Role library + runner image (web stack first) |
| FR-016, FR-018 | Build loop + Watchdog |
| FR-017 | Design stage: Architect agent writes a per-project ADR for the stack |
| FR-020 | Done transition requires verified acceptance criteria |
| FR-021 | `packages/office` + web |
| FR-022 | Event bus, `packages/events`, SSE |
| FR-023 | Web home page: office canvas, bottom bar, panels, run drawer |
| NFR-001, NFR-008 | No tenancy, no login, home network only |
| NFR-002, NFR-005, NFR-009 | ModelRuntime (ADR-0002), Scheduler concurrency |
| NFR-003, NFR-004 | GitProvider (GitHub default), compose stack in Proxmox VM |
| NFR-011 | GitHub private repo + Actions |
| NFR-012 | Port allocator; direct IP:port access |
| NFR-006 | ADR-0003 |
| NFR-007 | Runner container hardening (§6) |

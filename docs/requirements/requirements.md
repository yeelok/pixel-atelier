# PixelAtelier — Requirements

_Status: Draft · Last updated: 2026-12-03_

## 1. Scope
### MVP (v0.1)
End-to-end pipeline for a single user, covering all lifecycle stages with human approval gates:
**Idea/ticket → Spec → Architecture & plan → Code & tests → Review & CI → Deploy**, operated from a web dashboard, running on self-hosted infrastructure, powered by Claude.

**MVP done when:** the scope above works end to end — a run is "done" when its spec's acceptance criteria are met (FR-020); the factory MVP is done when this §1 scope is met.

### Later
APIs/backends, then CLI tools, then mobile (FR-010/FR-011).

## 2. Functional requirements
| ID | Requirement | Priority (MoSCoW) | Source | Status |
|---|---|---|---|---|
| FR-001 | Accept a natural-language product idea and produce a full greenfield application | Must | S1-Q1 | Confirmed |
| FR-002 | Accept a ticket/feature request against an existing repo and deliver a change (branch/PR) | Must | S1-Q1 | Confirmed |
| FR-003 | Requirements stage: turn a rough idea into a spec (PRD / user stories) | Must | S1-Q4 | Confirmed |
| FR-004 | Architecture & planning stage: choose stack, design system, break work into tasks | Must | S1-Q4 | Confirmed |
| FR-005 | Coding stage: write code and automated tests | Must | S1-Q4 | Confirmed |
| FR-006 | Review & CI stage: AI code review plus automated CI run | Must | S1-Q4 | Confirmed |
| FR-007 | Deploy stage: deploy to a self-hosted environment (e.g. Docker on own server) | Must | S1-Q4, S1-Q7 | Confirmed |
| FR-008 | Human approval gates after spec, after architecture/design, and before merge/deploy. Modified by S4-Q57: each gate is "ask when it matters" (default) or "always ask"; see FR-027 | Must | S1-Q3, S4-Q57 | Confirmed |
| FR-009 | Web dashboard to submit work, watch pipeline runs live, and approve/reject gates | Must | S1-Q6 | Confirmed |
| FR-010 | Support target app types: full-stack web, APIs/backends, mobile, scripts/CLI | Must — phased: web first (FR-011) | S1-Q8, S1-Q9 | Confirmed |
| FR-011 | MVP target app type is full-stack web apps; APIs, CLI tools, then mobile follow | Must | S1-Q9 | Confirmed |
| FR-012 | Gates show rendered spec/architecture docs with inline comments for change requests | Must | S1-Q13 | Confirmed |
| FR-013 | Gates show a code diff annotated with AI review notes | Must | S1-Q13 | Confirmed |
| FR-014 | Gates provide a live preview URL of the running app before deploy | Must | S1-Q13 | Confirmed |
| FR-015 | Gates show test results, coverage, and time/usage spent | Must | S1-Q13 | Confirmed |
| FR-016 | Between gates, agents iterate autonomously until tests and CI pass | Must | S1-Q14 | Confirmed |
| FR-017 | Architecture agent proposes the tech stack per project; owner approves it at the design gate | Must | S1-Q15 | Confirmed |
| FR-018 | Stuck-run backstop: pause the run on the same failure 5×, no progress for 30 min, or usage limit reached; notify owner; allow one-click resume | Must | S1-Q18 | Confirmed |
| FR-019 | Notifications (gate ready, run paused/failed/done) shown as an inbox/badge in the dashboard only | Must | S1-Q17 | Confirmed |
| FR-020 | Every spec produced at the requirements stage contains explicit acceptance criteria; a run is "done" only when they are all met and verified | Must | S1-Q20, Q-004 | Confirmed |
| FR-021 | Dashboard includes an animated 2.5D/3D **office view**: each agent is an employee at a desk showing its current job and live activity; jobs move between stage zones; gates land on the owner's desk. Concept: [office-view.md](../product/office-view.md) | Must — top-down pixel art in the style of pixtuoid (S3-Q39; was isometric 2.5D), one shared floor, fixed team + temp hires, full polish, original sprites (S3-Q40; AI-generated optional later, Q-007). Big chibi characters with walk, typing, blink, doze, wait, cheer and coffee animations; idle agents wander to the break room, cooler, lounge and other spots along walkable routes and chat (S4-Q41–Q43) | S2-Q22–Q27, S3-Q39–Q40, S4-Q41–Q43 | Confirmed |
| FR-022 | Orchestrator publishes a structured real-time event stream (agent status, tool use, stage changes, gates, usage limits) that all dashboard views consume | Must | S2-Q22, derived; ADR-0003 | Confirmed — ADR-0003 accepted (SSE + zod schemas in `packages/events`) |
| FR-023 | The office view is the dashboard's **home page**, full screen with no header bar (S4-Q46). A bottom bar shows live status (working, idle, waiting at gates, queue, usage or break countdown, spend) and a ticker of the latest message, and opens every dashboard feature as a panel over the floor: new run, runs, inbox, deployed apps, team, message log, help, sound. Runs and gate reviews open in a drawer without leaving the office. The plain list dashboard stays at `/dashboard` for accessibility and low-power devices. The office fills the screen and adjusts live on resize: the standard floor plan keeps its rooms in the same order and stretches them to fill the window, the extra space in the team rooms fills with evenly spaced, aligned desks and background staff, and spare floor gets sofas and decor, with TVs, a game corner, arcade machines, foosball, ping-pong, a drinks machine, an aquarium and armchairs in the break room, reception, your office and the hall, and a TV plays a game while someone sits or stands at it, and is off otherwise (S4-Q61). Resizing is steady: the layout at a 2000 px wide window is the base, a smaller window shows only the base objects that still fit and a bigger one adds more, so nothing appears when the window shrinks or vanishes when it grows; phones get a tall plan (S4-Q47–Q52) | Must | S4-Q44–Q52 | Confirmed |
| FR-024 | **Projects**: the owner can list projects and add one by name, with an existing repository or none (the factory creates one on GitHub on its first run when GitHub is set up). A new run can target any project: a change to its code (a feature run, also for apps kept only in the factory), or, for a project with no code yet, a new app built from scratch. Opened from the office's Projects panel (P) or the list view | Must | S4-Q56 | Confirmed |
| FR-025 | **Delete a project** from the factory: its runs, history, documents, previews, evidence, running app and local copy go; a repository on GitHub is kept. Refused while the project has a run in progress. From the Projects panel, with a confirmation that says what goes and what stays | Must | S4-Q57, S4-Q64 | Confirmed |
| FR-026 | **AI model per stage**: Settings choose the model for Spec, Design, Build, Review and QA (Default, Opus, Sonnet, Haiku, or a model ID) | Must | S4-Q57 | Confirmed |
| FR-027 | **Gates ask only when it matters**: under the default policy a gate approves itself unless its agent says the owner should decide, or a factory rule applies (a big spec, plan or change, high risk, a criterion neither shown working on the preview nor covered by tests that passed in the factory's own test run (S4-Q64), or a gate the owner already sent back). The owner sees why when asked. Each gate can be set to "always ask" (ADR-0007) | Must | S4-Q57 | Confirmed |
| FR-028 | **QA evidence**: QA plans browser and HTTP checks for every acceptance criterion; the factory runs them and keeps the steps (input), responses (output) and screenshots. The release gate and the finished run's report show this evidence first; code is reviewed by the AI reviewer and shown to the owner only on request (ADR-0007) | Must | S4-Q57 | Confirmed |
| FR-029 | **Coding rule: no comments** in generated apps' code (on by default, a setting). Agents are told; the review stage finds added comments and sends the work back with file and line | Must | S4-Q57 | Confirmed |
| FR-030 | **Relaunch a deployed app**: the Projects panel shows, for each deployed project, whether each deployed app answers right now and can start it again from its deployed commit on the same address; a failed relaunch shows the reason and the app's logs. When the factory starts, it relaunches deployed apps that are not running | Must | S4-Q58, S4-Q59 | Confirmed |
| FR-031 | **Clear finished runs** from the Runs list: done and failed runs are hidden, not deleted, and stay reachable with "Show cleared" | Should | S4-Q59 | Confirmed |
| FR-032 | **Clear the inbox**: one button deletes every message (gates still show in the status bar and on their runs) | Should | S4-Q59 | Confirmed |
| FR-033 | **The PM asks before the spec**: the PM collects functional and non-functional requirements from the owner as short multiple-choice questions, each with a recommended option already chosen, a one-line reason, and a picture (image, chart or small HTML page) where it helps; the owner answers with clicks or their own words, and can add more requirements in a free text box at the bottom; the PM may ask a new round when the answers raise something new; the spec lists FRs and NFRs from the answers. Always on a new app, at most 3 rounds ([ADR-0011](../adr/0011-pm-questions-before-the-spec.md)) | Must | S4-Q68, S4-Q69 | Confirmed |

## 3. Non-functional requirements
| ID | Category | Requirement | Source | Status |
|---|---|---|---|---|
| NFR-001 | Tenancy | Single user; no multi-tenancy, billing or org management needed | S1-Q2 | Confirmed |
| NFR-002 | AI platform | Agents powered by Claude; default runtime is the unmodified Claude Code CLI on the owner's subscription, with an API-key (Agent SDK) fallback | S1-Q5, Q-002 | Confirmed — ADR-0002 accepted |
| NFR-003 | Hosting | Generated apps' code is pushed to a **hosted git service — GitHub by default, others (e.g. Bitbucket) via pluggable provider**; builds, previews and deployments stay self-hosted in the factory VM | S1-Q7, S2-Q33 | Confirmed (revised) |
| NFR-004 | Runtime | Factory runs in a **dedicated VM** on the owner's Proxmox host (AMD Ryzen 9 9955HX, 96 GB RAM); dashboard on home LAN (see NFR-008) | S1-Q10, S1-Q19, S2-Q32 | Confirmed |
| NFR-005 | Cost | Use the owner's Claude subscription (Claude Code headless) instead of metered API; pipeline must cope with plan usage limits (queueing, pause/resume) | S1-Q11 | Confirmed |
| NFR-006 | Tech stack | Factory built in TypeScript: Next.js dashboard, Node backend/orchestrator; agent runtime per ADR-0002; full stack in ADR-0003 | S1-Q12 | Confirmed — ADR-0003 accepted |
| NFR-007 | Security | Each pipeline run executes in its own Docker container with no host access; secrets injected per project | S1-Q16 | Confirmed |
| NFR-008 | Access | Dashboard reachable on the home LAN only; not exposed to the internet | S1-Q19 | Confirmed |
| NFR-009 | Capacity | Owner is on Claude **Pro**: assume one active agent at a time by default (configurable concurrency), work queued across usage windows; no monthly API credits, so the API-key fallback is paid | Q-005 | Confirmed |
| ~~NFR-010~~ | Access | ~~Dashboard requires a login~~ — **Withdrawn**: owner decided no login (LAN-only is enough) | S2-Q31 | Withdrawn |
| NFR-011 | Source control | PixelAtelier's own source code is hosted in a **private GitHub repo** with GitHub Actions CI | S2-Q28 | Confirmed |
| NFR-012 | Ingress | **No reverse proxy entries.** Dashboard, previews and deployed apps are reached directly at `http://<factory-vm-ip>:<port>` on the home network; previews and apps get a **random free port** from a reserved range | S2-Q29, S2-Q34 | Confirmed (revised) |
| NFR-013 | Git auth | Git operations use **SSH keys per git service**, kept on the factory VM and set up by the owner; no GitHub App. Keys are used only by the orchestrator, never mounted into runner containers. **On the factory VM (`SANDBOX=host`) agents run on the VM and can read the key** (S4-Q65, ADR-0009); keep it to the factory's repositories | S2-Q36, S4-Q65 | Confirmed (key isolation applies to `SANDBOX=docker` only) |
| NFR-014 | Git API | A **GitHub token** created by the owner is used **only by the orchestrator** to create repos and open/merge PRs through the GitHub REST API. Stored on the VM alongside the SSH keys, never passed to agents. **Modified by S4-Q65:** on the factory VM (`SANDBOX=host`) agents also get it as `GH_TOKEN` for `gh`; it should be a fine-grained token limited to the factory's apps (permissions in `deploy/README.md`). Other services get their own token when their adapter is added | S2-Q38, S4-Q65 | Confirmed |

## 4. Constraints & assumptions
- Single owner/operator; security model is "trusted single user" but generated code must run sandboxed (containers).
- Throughput limited by Claude subscription usage limits (Agent SDK / `claude -p` draw from plan limits when signed in with the plan).
- Subscription auth is valid only via the unmodified Claude Code binary; `-p` may default to API-key-only `--bare` in future (ADR-0002).

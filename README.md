# PixelAtelier

An AI software factory: Claude-powered agents turn an idea or ticket into working, tested, deployed software, with you approving at key gates. Shown as an animated pixel-art office where each agent is an employee at a desk.

> Status: the MVP is built and runs end to end. What's done, the decisions made along the way and what needs you are in [docs/progress.md](docs/progress.md); changes are in [CHANGELOG.md](CHANGELOG.md).

![The office view: each agent is a pixel-art employee at a desk](docs/images/office.png)

## How a run works

You type an idea (a new app) or a ticket (a change to an existing repo). Six Claude Code
agents (PM, Architect, Engineer, QA, Reviewer, DevOps) carry it through a fixed pipeline, and
you approve at three gates:

```mermaid
flowchart LR
    idea([Idea or ticket]) --> q[PM asks you<br/>short questions]
    q --> spec[Spec +<br/>acceptance criteria]
    spec --> g1{{Spec gate}}
    g1 --> design[Architecture,<br/>stack, task plan]
    design --> g2{{Design gate}}
    g2 --> build[Build until<br/>tests are green]
    build --> review[Review + QA on<br/>a live preview]
    review --> g3{{Release gate}}
    g3 --> deploy[Merge PR,<br/>deploy, health check]
    deploy --> done([Done, with evidence])
```

- **Gates ask only when it matters.** An automatic gate approves itself unless an agent or a
  factory rule says a person should decide. QA's screenshots and responses from the preview
  are the evidence you review ([ADR-0007](docs/adr/0007-automatic-gates-and-qa-evidence.md)).
- **Rejections loop back** with your inline comments in the next prompt. Review findings,
  red CI or a failed health check send the run back to Build.
- **Usage limits pause, not fail.** Runs pause at the plan's limit and resume by themselves
  when it resets. A watchdog catches agents that stop making progress.
- **Agents' workspaces are untrusted.** Work is fetched into a trusted mirror per project, and
  only the orchestrator holds git credentials and pushes
  ([ADR-0005](docs/adr/0005-workspace-trust-and-sandbox.md)).
- **Claude Code CLI as the agent runtime,** on a subscription by default and an API key as
  a switch, chosen after reading Anthropic's terms
  ([ADR-0002](docs/adr/0002-claude-auth-and-agent-runtime.md)).
- **Stack:** TypeScript monorepo (pnpm + Turborepo), Fastify + XState + pg-boss orchestrator
  on PostgreSQL (PGlite for local runs), Next.js dashboard, PixiJS office, Docker for runners,
  previews and apps, Playwright end-to-end tests
  ([ADR-0003](docs/adr/0003-factory-tech-stack.md)). Full design:
  [architecture overview](docs/architecture/overview.md).

## How it was built

I set the requirements and the architecture first: a recorded Q&A
([discovery log](docs/requirements/discovery-log.md)), the
[requirements](docs/requirements/requirements.md), and ADRs 0002–0003. The MVP was then built
with Claude Code in vertical slices over about five days (2026-12-03 to 12-07). Decisions the
agent made on its own during the build are written up as ADRs for my review, marked
"Proposed" until I accept them. The build log is in [docs/progress.md](docs/progress.md).

## Run it

- **On the factory VM:** clone this repository and run [`deploy/vm/install.sh`](deploy/vm/install.sh). It installs what's missing, asks for your settings and tokens, and starts the factory. [deploy/README.md](deploy/README.md) explains each step, the GitHub token's permissions, and updating the factory.
- **On a laptop, with fake agents** (no Claude or GitHub needed):

  ```bash
  corepack enable && pnpm install && pnpm build
  SANDBOX=local RUNTIME=fake pnpm --filter @pixel-atelier/orchestrator start
  pnpm --filter @pixel-atelier/web dev     # http://localhost:3000
  ```

## Repository layout

Each folder has a README with more detail.

| Folder                                                   | What it is                                                    |
| -------------------------------------------------------- | ------------------------------------------------------------- |
| [apps/orchestrator](apps/orchestrator/README.md)         | The factory's engine: run pipeline, agents, git, deploys, API |
| [apps/web](apps/web/README.md)                           | The dashboard and the pixel-art office                        |
| [packages/events](packages/events/README.md)             | Shared schemas for events and the API                         |
| [packages/office](packages/office/README.md)             | The office view's renderer                                    |
| [packages/runtime](packages/runtime/README.md)           | Runs Claude Code for each agent                               |
| [packages/git](packages/git/README.md)                   | GitHub: repositories and pull requests                        |
| [packages/roles](packages/roles/README.md)               | The agents' roles and prompts                                 |
| [packages/config](packages/config/README.md)             | Shared TypeScript settings                                    |
| [images/factory-runner](images/factory-runner/README.md) | Container image for agents and apps                           |
| [assets/sprites](assets/sprites/README.md)               | Pixel-art sprites                                             |
| [deploy](deploy/README.md)                               | **How to deploy the factory**                                 |
| [tests/e2e](tests/e2e/README.md)                         | Browser tests of the whole factory                            |
| [docs](docs/README.md)                                   | All documentation (index)                                     |

## Development

Requirements: Node.js 24 (`.nvmrc`), with pnpm managed by Corepack (version pinned in `package.json`).

```bash
corepack enable          # once: puts the pinned pnpm on your PATH
pnpm install
pnpm --filter @pixel-atelier/orchestrator exec playwright-core install chromium   # once: QA's browser, used by tests
pnpm check               # format check, lint, typecheck, test, build
pnpm e2e                 # browser tests (builds first)
```

Other scripts: `pnpm format`, `pnpm lint:fix`, `pnpm test`, `pnpm build`. Set `TURBO_TELEMETRY_DISABLED=1` to opt out of Turborepo telemetry.

## Key docs

- [Documentation index](docs/README.md)
- [Requirements](docs/requirements/requirements.md) · [Architecture](docs/architecture/overview.md) · [Decisions (ADRs)](docs/adr/) · [Office view](docs/product/office-view.md)
- [Deployment](deploy/README.md) · [Progress](docs/progress.md) · [Changelog](CHANGELOG.md)

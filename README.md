# PixelAtelier

An AI software factory: Claude-powered agents turn an idea or ticket into working, tested, deployed software, with you approving at key gates. Shown as an animated pixel-art office where each agent is an employee at a desk.

> Status: the MVP is built and runs end to end. What's done, the decisions made along the way and what needs you are in [docs/progress.md](docs/progress.md); changes are in [CHANGELOG.md](CHANGELOG.md).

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
pnpm check               # format check, lint, typecheck, test, build
pnpm e2e                 # browser tests (builds first)
```

Other scripts: `pnpm format`, `pnpm lint:fix`, `pnpm test`, `pnpm build`. Set `TURBO_TELEMETRY_DISABLED=1` to opt out of Turborepo telemetry.

## Key docs

- [Documentation index](docs/README.md)
- [Requirements](docs/requirements/requirements.md) · [Architecture](docs/architecture/overview.md) · [Decisions (ADRs)](docs/adr/) · [Office view](docs/product/office-view.md)
- [Deployment](deploy/README.md) · [Progress](docs/progress.md) · [Changelog](CHANGELOG.md)

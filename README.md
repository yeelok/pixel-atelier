# PixelAtelier

> Status: **Setup**: requirements, architecture and stack (ADR-0003) accepted. Code scaffolding in progress.

An AI software factory: Claude-powered agents turn an idea or ticket into working, tested, deployed software, with you approving at key gates. Shown as an animated pixel-art office where each agent is an employee at a desk.

## Repository layout

```
.
├── apps/
│   ├── web/                 # Next.js dashboard + pixel-art office view
│   └── orchestrator/        # Pipeline, scheduler, runners, event bus
├── packages/
│   ├── events/              # Shared zod event/API schemas
│   ├── office/              # PixiJS office renderer
│   ├── runtime/             # ModelRuntime (Claude Code CLI / API key)
│   ├── git/                 # GitProvider (GitHub default)
│   ├── roles/               # Agent role prompts & skills
│   └── config/              # Shared tsconfig / lint / format
├── images/factory-runner/   # Agent container image
├── assets/sprites/          # Pixel-art sprites + manifest
├── deploy/                  # Factory VM compose stack
├── tests/e2e/               # Playwright tests
├── .github/workflows/       # CI
└── docs/
    ├── product/             # vision, office view, naming
    ├── requirements/        # requirements, discovery log, open questions
    ├── architecture/        # C4 overview
    ├── research/            # dated research notes
    └── adr/                 # Architecture Decision Records
```

## Development

Requirements: Node.js 24 (`.nvmrc`), with pnpm managed by Corepack (version pinned in `package.json`).

```bash
corepack enable          # once: puts the pinned pnpm on your PATH
pnpm install
pnpm check               # format check, lint, typecheck, test, build
```

Other scripts: `pnpm format`, `pnpm lint:fix`, `pnpm test`, `pnpm build`. Set `TURBO_TELEMETRY_DISABLED=1` to opt out of Turborepo telemetry.

## Key docs

- [Requirements](docs/requirements/requirements.md) · [Architecture](docs/architecture/overview.md) · [Decisions](docs/adr/) · [Office view](docs/product/office-view.md)

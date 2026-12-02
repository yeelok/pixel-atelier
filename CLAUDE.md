# CLAUDE.md

Guidance for AI assistants working in the **PixelAtelier** repository (an AI software factory).

## Project phase

**Setup** (since 2026-12-03). MVP scope is in `docs/requirements/requirements.md` and the stack is accepted in ADR-0003. Follow `docs/architecture/overview.md` §8 for the code layout.

## Commands

- `pnpm install`, then `pnpm check` before every commit (format, lint, typecheck, test, build). CI runs the same steps.
- Pin exact dependency versions (no `^`/`~`). Prefer releases at least 2 weeks old.
- TypeScript stays below 6.1 until typescript-eslint supports newer versions.

## Secrets

Never commit or log secrets: Claude OAuth token, GitHub token, SSH keys, `.env` files. They live on the factory VM only and are read by the orchestrator (NFR-013, NFR-014).

## Documentation rules

- Every requirement session: append a dated entry to `docs/requirements/discovery-log.md` (questions asked + answers, verbatim-ish).
- Promote confirmed answers into `docs/requirements/requirements.md` with stable IDs (`FR-001`, `NFR-001`). Never renumber; mark removed ones as `~~Withdrawn~~`.
- Anything unanswered or ambiguous goes into `docs/requirements/open-questions.md` (`Q-001`...). Close by linking the answer.
- Significant technical decisions get an ADR in `docs/adr/NNNN-title.md` using `0000-template.md`.
- Record notable doc/code changes in `CHANGELOG.md` under `[Unreleased]`.
- Research backing a decision goes in `docs/research/YYYY-MM-DD-topic.md`, citing sources; link it from the ADR or question it resolves.

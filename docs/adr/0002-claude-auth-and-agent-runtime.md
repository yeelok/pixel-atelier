# 0002. Claude auth and agent runtime

- Status: Accepted (2026-12-03)
- Date: 2026-12-03
- As built (2026-12-08): the fallback mode is called `api-key` and runs the same Claude Code CLI with `ANTHROPIC_API_KEY`, not the Agent SDK ([ADR-0004](0004-orchestrator-internals.md), Proposed). A third mode, `fake`, runs scripted agents for tests and demos.

## Context
NFR-005 asks to use the owner's Claude subscription rather than a metered API. NFR-006 assumed the TypeScript Claude Agent SDK. Research ([2026-12-03](../research/2026-12-03-claude-subscription-auth.md)) found that subscription OAuth is intended for the unmodified Claude Code binary, that Agent SDK products should use API keys, and that `-p` will default to `--bare` (API-key-only) in a future release.

## Options considered
1. **Agent SDK + subscription OAuth**: simplest code, but outside the clearly permitted path and at risk of enforcement.
2. **Claude Code CLI (`claude -p --output-format stream-json`) as a subprocess in each run container, auth via `CLAUDE_CODE_OAUTH_TOKEN`**: clearly permitted personal use of the unmodified binary, still gets Claude Code's tools/skills/hooks. Parsing a CLI stream is less ergonomic than SDK calls.
3. **Agent SDK + API key only**: cleanest technically, but metered cost (offset by Max/Ultra monthly credits).

## Decision
Use **option 2 as the default** behind a `ModelRuntime` interface, with **option 3 as a configurable fallback** (`runtime: cli-subscription | sdk-api-key`). The TypeScript orchestrator owns pipeline state. Agents are Claude Code CLI processes inside per-run containers (NFR-007).

## Consequences
- Complies with current terms for personal use; switching to an API key is a config change, not a rewrite.
- NFR-006 is amended: "Claude Agent SDK (TS)" becomes "Claude Code CLI runtime by default, Agent SDK when in API-key mode".
- Must handle: plan usage limits (FR-018), OAuth token expiry (1 year, warn at <10 days), and never leaking `ANTHROPIC_API_KEY` into subscription-mode containers.
- Re-check if `-p` makes `--bare` the default or the policy changes.

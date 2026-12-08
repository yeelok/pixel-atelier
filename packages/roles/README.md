# packages/roles

What the six core agents (PM, Architect, Engineer, QA, Reviewer, DevOps) are told, and the files they hand back.

- `roles.ts`: one `RoleDefinition` per role: a system prompt (passed with `--append-system-prompt`, so a generated repo keeps its own `CLAUDE.md`) and a turn budget.
- `prompts.ts`: the task prompt for each stage (`specPrompt`, `designPrompt`, `buildPrompt`, `reviewPrompt`, `qaPlanPrompt` …), including the owner's comments and answers.
- `conventions.ts`: the files agents write and the orchestrator reads (spec, design and task plan under `docs/runs/<runId>/`, and scratch files under `.pixel-atelier/`: test results, review, QA plan, PM questions, gate check), and the acceptance-criteria format.
- `manifest.ts`: the `pixel-atelier.json` app manifest (install, test, build and start commands, port, health path).

There are no skills or `CLAUDE.md` templates: everything an agent needs is in these prompts.

```bash
pnpm --filter @pixel-atelier/roles test
```

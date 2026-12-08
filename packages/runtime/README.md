# packages/runtime

ModelRuntime (ADR-0002): runs Claude Code CLI agents (`claude -p --output-format stream-json`) and turns their output into events and results.

- `cli.ts`: `CliRuntime`. Builds the command line and environment for one agent run. Auth modes:
  - `cli-subscription` (default): passes the owner's OAuth token, and refuses to start if `ANTHROPIC_API_KEY` is set, so nothing is billed to the API by accident.
  - `api-key`: the same CLI with `ANTHROPIC_API_KEY` (the paid fallback; ADR-0004 explains why this replaced an Agent SDK runtime).
- `stream.ts`: the stream-json parser (tool calls, text, usage, usage-limit and auth errors). `fixtures/` holds real CLI output it is tested against.
- `local.ts`: `LocalLauncher`, which runs the CLI as a process on this machine with an allow-list of host variables.
- `fake.ts`: `FakeRuntime` and `FakeLauncher` for tests and for demos without Claude (`RUNTIME=fake`).

Where the process runs (a runner container, the VM, or a laptop) is chosen by the orchestrator's sandbox (`SANDBOX`, ADR-0009).

```bash
pnpm --filter @pixel-atelier/runtime test
```

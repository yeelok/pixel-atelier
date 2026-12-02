# 0005. Workspace trust boundary, git flow and sandbox

- Status: Proposed (made during the overnight build, 2026-12-03; needs owner review)
- Date: 2026-12-03
- Related: ADR-0002, ADR-0003, ADR-0004, NFR-007, NFR-013, NFR-014, [architecture overview §6](../architecture/overview.md)

## Context
Agents run with `bypassPermissions` inside containers and can write anything in the run's workspace, including `.git/config`, hooks, symlinks and the files the orchestrator later reads back (`review.json`, the manifest). The orchestrator holds the SSH key (NFR-013) and the GitHub token (NFR-014). If it ran `git push` from the agent's workspace, a hostile or confused agent could set `core.sshCommand`, a hook or a `url.insteadOf` and get the orchestrator to run code or leak the key.

## Options considered
1. **Push from the workspace.** Simple, but it trusts files the agent controls: rejected.
2. **Push from inside the container with the key mounted.** The agent could read the key: rejected (NFR-013).
3. **Trusted bare mirror per project.** The orchestrator owns `data/repos/<project>.git`. Workspaces are cloned from it, and finished work is *fetched* back from the workspace over `file://` into the mirror. Only the mirror ever talks to the remote. Chosen.

## Decision
- **Git**:
  - Every orchestrator git command runs with `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`, `core.hooksPath=/dev/null` and an explicit `GIT_SSH_COMMAND` (key + known_hosts from the VM).
  - Committing happens **inside the sandbox** (`git add -A && git commit` as the runner user).
  - The orchestrator then fetches the run branch from the workspace into the mirror. A fetch reads objects only and never runs the source repo's config or hooks.
  - Pushes, merges (fast-forward or GitHub PR squash) and deploy exports all use the mirror.
- **Reading agent files**:
  - Docs, design and manifest are read from the **mirror** with `git show <branch>:<path>`, so they are exactly what was committed.
  - Scratch reports under `.pixel-atelier/` (kept out of commits via `.git/info/exclude`) are read with `readWorkspaceFile`, which resolves real paths, refuses symlinks and anything outside the workspace, and caps the size.
- **Sandbox**:
  - Runner containers are non-root (`1000:1000`), with `CapDrop: ALL`, `no-new-privileges`, and memory and CPU limits.
  - Only the workspace is bind-mounted. Containers sit on a dedicated `agents` network; QA uses the `apps` network to reach the app under test.
  - Previews and deployed apps run as separate containers of the same image, with `restart: unless-stopped` for apps.
- **Secrets**:
  - The orchestrator reads secrets from `*_FILE` paths only.
  - Agent environments are built from an allow-list, and `ANTHROPIC_API_KEY` is refused in subscription mode.
  - Per-project app secrets are AES-256-GCM encrypted in Postgres, keyed by `SECRETS_KEY_FILE`. They are injected only into app, preview and test containers, never into agent prompts.
- **Local development** (`SANDBOX=local`) runs agents and apps as plain processes with no isolation. It logs a warning and is meant for fake-runtime demos and tests only.

## Consequences
- The SSH key and GitHub token never enter a container, and nothing the agent writes is ever executed by the orchestrator.
- An extra copy of every repo lives on the VM (small for MVP-sized apps).
- Health probes for previews and apps run *inside* their containers (`docker exec` of a node fetch), so the orchestrator never needs to join the apps network.
- Feature runs on an existing repo need the SSH key. Without it the run pauses with a clear reason instead of failing.

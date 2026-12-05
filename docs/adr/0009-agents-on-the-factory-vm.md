# 0009. Agents run on the factory VM, and apps run from their own Dockerfile

- Status: Accepted
- Date: 2026-12-05

## Context

ADR-0005 put each agent in a locked-down runner container: no Docker socket, no credentials,
only its own workspace. It also ran every preview and deployed app from the manifest's start
command inside that runner image.

The owner wants the factory VM simpler, and wants agents to check apps the way they ship: the
owner's apps are designed to run as Docker containers (S4-Q65). Inside a runner container an
agent can't use Docker, so it can't build or run the app's image.

## Options considered

1. **Keep runner containers (ADR-0005) and add Docker inside them** (Docker-in-Docker or
   sysbox). Agents stay away from the VM's credentials, but it's more to set up and maintain,
   which is what the owner wants to avoid.
2. **Agents on the VM in Claude's auto mode, apps from their Dockerfile.** Simple: the VM has
   `claude`, `gh` and Docker, and agents use them directly. Agents can reach everything on the
   VM.
3. **Agents on the VM with an allow-list (ADR-0008).** Safer, but every Docker command an
   agent needs would have to be listed, and `docker run` alone can mount the whole VM, so the
   list would protect little.

## Decision

Option 2, chosen by the owner.

- `SANDBOX=host`: agents run as `claude -p` on the VM with `--permission-mode auto`. Checks
  (install, test, build) run on the VM too. The CLI uses the token file, or the VM's own
  `claude` login when there is none.
- `APPS=dockerfile` (the default with `SANDBOX=host`): previews and deployed apps are built
  with `docker build` from the `Dockerfile` at the app's root and run with `docker run`,
  publishing the app's port on the VM. The app gets `PORT` and its settings; values go through
  the docker CLI's environment, not its arguments. Removing a preview also removes its image.
  Containers outlive the orchestrator, so restarts leave previews and apps running.
- The Architect and Engineer are told the app needs a `Dockerfile` and `.dockerignore`, and
  the Engineer is asked to build and run the image before finishing.
- Agents get the GitHub token as `GH_TOKEN` (set by `deploy/vm/run-orchestrator.sh`).
- The orchestrator and dashboard run as systemd user services; Postgres stays in a container
  (`deploy/vm/`).
- A laptop keeps `SANDBOX=local` with the allow-list (ADR-0008). `SANDBOX=docker` (ADR-0005)
  stays available.

## Consequences

- Agents can check their own work with Docker, `gh` and anything else on the VM, and the
  release is the same image QA checked.
- **NFR-013 and NFR-014 no longer hold on the VM:** agents can read the SSH key, the GitHub
  token and the Claude token, use Docker as root, and read every app's settings. Auto mode's
  checks are the guard against an agent misled by something it read. To keep the damage
  small, the deploy guide asks for a factory-only GitHub organization with a token limited to
  it, and for the VM to be kept off the rest of the LAN.
- Apps must ship a `Dockerfile` that serves on `PORT`. Apps with several containers need
  `compose.yaml` support, not built yet.
- Auto mode was tried on a laptop with a `claude` login; whether it ever blocks a normal step,
  and what it adds to usage, will show on the first real runs on the VM. An agent whose
  command is blocked says so in its report.

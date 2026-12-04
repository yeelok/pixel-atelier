# deploy

The factory stack for the dedicated VM (NFR-004): Postgres, the orchestrator and the web dashboard. Run containers, previews and deployed apps are started by the orchestrator through the Docker socket, not by compose.

## One-time VM setup

Run everything below on the VM, as the user that owns `/srv/pixel-atelier` (uid 1000 is assumed throughout).

1. **Install Docker** (Engine + compose plugin). Note the docker group id:

   ```bash
   getent group docker | cut -d: -f3
   ```

2. **Data directory**:

   ```bash
   sudo mkdir -p /srv/pixel-atelier/data && sudo chown 1000:1000 /srv/pixel-atelier/data
   ```

3. **Runner image**:

   ```bash
   docker build -t pixel-atelier-runner:latest images/factory-runner
   ```

4. **Config**: copy `deploy/.env.example` to `deploy/.env` and set `POSTGRES_PASSWORD`, `DOCKER_GID`, `PUBLIC_HOST` and `GITHUB_OWNER`.

5. **Secrets**: one file per secret in `deploy/secrets/`. The folder is gitignored, and every file must be owned by uid 1000 with mode `600`.

   | File                 | What                                                           | Needed for                         |
   | -------------------- | -------------------------------------------------------------- | ---------------------------------- |
   | `claude_oauth_token` | Output of `claude setup-token` (Claude subscription, ADR-0002) | `RUNTIME=cli-subscription`         |
   | `git_ssh_key`        | Private SSH key the owner added to GitHub (NFR-013)            | Pushing to and cloning from GitHub |
   | `github_token`       | Fine-grained token: create repos, open and merge PRs (NFR-014) | Creating repos and PR merges       |
   | `secrets_key`        | 32 random bytes as hex: `openssl rand -hex 32`                 | Per-project app secrets            |

   The factory reads `claude_oauth_token` again before every agent run, so to replace an expired token, overwrite the file and press Resume on the paused run; no restart is needed. The other secrets are read at startup.

   The SSH key, GitHub token and secrets key are optional. Without them the factory keeps work in its local git mirror and merges locally, and project secrets are disabled. Existing-repo (feature) runs need the SSH key.

   ```bash
   mkdir -p deploy/secrets && chmod 700 deploy/secrets
   claude setup-token                      # paste the token into deploy/secrets/claude_oauth_token
   openssl rand -hex 32 > deploy/secrets/secrets_key
   chmod 600 deploy/secrets/*
   ```

6. **Start**:

   ```bash
   docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --build
   ```

   The dashboard is then on `http://<PUBLIC_HOST>:3000` (NFR-008: LAN only, no login per the withdrawn NFR-010), and the API on `http://<PUBLIC_HOST>:4000/api/health`. Previews and deployed apps get random ports in `PORT_RANGE` (default 41000–41999) on the same host (NFR-012). Open that range in the VM firewall for the LAN only.

## Security notes

- Secrets reach the orchestrator only as files ([ADR-0005](../docs/adr/0005-workspace-trust-and-sandbox.md)). The Claude token goes into an agent container's environment for that one run. The SSH key and GitHub token never leave the orchestrator.
- The orchestrator has the Docker socket, which makes it root-equivalent on the VM. That is why the factory gets a dedicated VM (NFR-004).
- Run containers drop all capabilities, run as uid 1000 and see only their own workspace.

## Local development (no VM)

```bash
pnpm install && pnpm build
SANDBOX=local RUNTIME=fake pnpm --filter @pixel-atelier/orchestrator start
pnpm --filter @pixel-atelier/web dev     # http://localhost:3000, proxies /api to :4000
```

This setup uses file-backed PGlite in `./data` and an in-memory queue, and the scripted fake agents build a small demo app. `SANDBOX=local` gives no isolation, so use it only with the fake runtime or for short trusted experiments.

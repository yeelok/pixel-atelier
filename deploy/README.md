# deploy

How to run PixelAtelier on the factory VM (NFR-004): a Debian or Ubuntu VM on Proxmox.

**Fastest way:** make the VM, clone this repository, and run [`deploy/vm/install.sh`](vm/install.sh) ([Quick setup](#quick-setup)).

The orchestrator and the dashboard run directly on the VM. Agents are `claude -p` processes on the VM in Claude's **auto** mode, so they can use `docker`, `gh` and the rest of the VM to build and check your apps. Previews and deployed apps are built from **each app's own `Dockerfile`** and run as Docker containers. Postgres runs in a container. ([ADR-0009](../docs/adr/0009-agents-on-the-factory-vm.md))

> **What this means for security.** Agents can use everything on the VM: your Claude login, the GitHub token and SSH key, the factory's database and every app's settings. Docker access also makes them root on the VM. Claude's auto mode is the guard against an agent tricked by something it read. Keep the damage small: give the factory [its own GitHub organization and a token limited to it](#github-token), and keep the VM away from the rest of your network (step 1).

## Quick setup

1. **Make the VM** as in [step 1 below](#one-time-vm-setup-by-hand): Debian 12/13 or Ubuntu 22.04/24.04, with the firewall rules.
2. **Get the code**, logged in as your own user (not root):

   ```bash
   sudo apt-get update && sudo apt-get install -y git
   git clone https://github.com/<you>/pixel-atelier.git ~/pixel-atelier
   ```

   For a private repository, GitHub asks for a password: paste a personal access token that can read it.

3. **Run the install script:**

   ```bash
   ~/pixel-atelier/deploy/vm/install.sh
   ```

   It checks each step and only fixes what's missing:
   - installs Docker, Node.js 24, pnpm, the GitHub CLI and Claude Code;
   - builds the factory and QA's browser;
   - writes `factory.env` (it asks for the VM's address and your GitHub owner, and picks a database password);
   - makes the app settings key;
   - offers your own SSH key (`~/.ssh/id_ed25519`, if it has no passphrase) or makes one just for the factory, shows the public key to add to GitHub, and tests it;
   - asks for the [GitHub token](#github-token) and a Claude token (`claude setup-token`), and tests the GitHub token;
   - starts Postgres and the two services, and checks the dashboard answers.

   The first run adds you to the `docker` group: reboot once (`sudo reboot`) when it says so, then run it again to finish. Tokens are never shown on screen.

4. **Check it works:** open `http://<VM address>:3000` and start a small run (step 8 below).

Run the script again any time: after `git pull` it offers to rebuild and restarts the services. To only see what's done and what's missing:

```bash
~/pixel-atelier/deploy/vm/install.sh --check
```

## One-time VM setup, by hand

What the script does, step by step. Run everything as your own user on the VM (not root), with the repository cloned to `~/pixel-atelier`.

1. **Make the VM.** Suggested: 8 vCPU (CPU type `host`), 32 GB RAM, 250 GB disk, a fixed LAN IP. In the Proxmox firewall for this VM, allow ports `3000` (dashboard) and `41000–41999` (previews and apps) from your LAN only, and block the VM from reaching your other homelab machines if you can. Use the Proxmox firewall rather than `ufw`: Docker's published ports bypass `ufw`.

2. **Install the tools.**
   - Docker Engine with the compose plugin, then add yourself to the docker group and log in again:

     ```bash
     sudo usermod -aG docker "$USER"
     ```

   - Node.js 24 installed system-wide (for example from NodeSource), so it is in `/usr/bin` or `/usr/local/bin`. Then pnpm:

     ```bash
     sudo corepack enable
     ```

   - The Claude Code CLI, as in Anthropic's install guide. Check it runs with `claude --version`.
   - The GitHub CLI `gh`. It doesn't need a login: the factory gives agents the GitHub token as `GH_TOKEN` (step 5).
   - Keep services running after you log out:

     ```bash
     sudo loginctl enable-linger "$USER"
     ```

3. **Get the code and build it.**

   ```bash
   git clone git@github.com:<you>/pixel-atelier.git ~/pixel-atelier
   cd ~/pixel-atelier
   pnpm install && pnpm build
   cd apps/orchestrator && npx playwright-core install --with-deps chromium   # QA's browser
   ```

4. **Settings.**

   ```bash
   mkdir -p ~/.config/pixel-atelier
   cp ~/pixel-atelier/deploy/vm/factory.env.example ~/.config/pixel-atelier/factory.env
   chmod 600 ~/.config/pixel-atelier/factory.env
   ```

   Edit it:
   - Set `POSTGRES_PASSWORD`, and use the same password in `DATABASE_URL`.
   - Set `PUBLIC_HOST` to the VM's LAN IP.
   - Set `GITHUB_OWNER`, and set `GITHUB_OWNER_IS_ORG=true` for an organization.

5. **Secrets.** Put one file per secret in `~/.config/pixel-atelier/secrets/`, each readable only by you:

   | File                 | What                                                                                                                                                               | Without it                                       |
   | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
   | `claude_oauth_token` | Output of `claude setup-token`: a long-lived token for your subscription                                                                                           | Agents use your `claude` login on the VM instead |
   | `github_token`       | Fine-grained GitHub token, see [GitHub token](#github-token)                                                                                                       | Work stays in the factory's own git copy         |
   | `git_ssh_key`        | Private SSH key whose public half is on GitHub, for pushing and cloning; can be a link to your own key, e.g. `ln -s ~/.ssh/id_ed25519 git_ssh_key` (no passphrase) | Changes to existing GitHub repos can't run       |
   | `secrets_key`        | 32 random bytes as hex, to encrypt each app's settings                                                                                                             | Apps can't have settings                         |

   ```bash
   mkdir -p ~/.config/pixel-atelier/secrets && chmod 700 ~/.config/pixel-atelier/secrets
   cd ~/.config/pixel-atelier/secrets
   claude setup-token                 # paste the token it prints into claude_oauth_token
   openssl rand -hex 32 > secrets_key
   ssh-keygen -t ed25519 -N '' -C pixel-atelier -f git_ssh_key   # add git_ssh_key.pub to GitHub
   chmod 600 *
   ```

   The factory reads `claude_oauth_token` again before every agent run, so to replace an expired token, overwrite the file and press Resume on the paused run. The other secrets are read when the factory starts.

6. **Start Postgres.**

   ```bash
   cd ~/pixel-atelier
   docker compose -f deploy/vm/compose.yaml --env-file ~/.config/pixel-atelier/factory.env up -d
   ```

7. **Start the factory.**

   ```bash
   mkdir -p ~/.config/systemd/user
   cp ~/pixel-atelier/deploy/vm/pixel-atelier-*.service ~/.config/systemd/user/
   systemctl --user daemon-reload
   systemctl --user enable --now pixel-atelier-orchestrator pixel-atelier-web
   ```

   The dashboard is on `http://<PUBLIC_HOST>:3000` (LAN only, no login: NFR-008, NFR-010 withdrawn). Logs:

   ```bash
   journalctl --user -u pixel-atelier-orchestrator -f
   ```

8. **Check it works.** Start a small run from the dashboard, for example "A page that says hello". The run should reach Done without an agent saying a command was blocked. If one was, its report (on the agent's desk and in the run's activity) says which command.

## Your apps

The factory builds each app from the `Dockerfile` at its repository root. It runs the image with `PORT` set to the `port` in the app's `pixel-atelier.json`, plus the app's settings as environment variables. The app must listen on `PORT` on all interfaces (`0.0.0.0`) and answer its `healthPath`. The factory's agents are told this, and new apps get a `Dockerfile` and `.dockerignore`.

The same image serves the preview at the release gate and the live app. Previews and apps keep running when the factory restarts; a deployed app also comes back after a VM reboot.

An app made of several containers (for example with a database) also has a `compose.yaml` at its root, and the factory runs it with `docker compose` as one project ([ADR-0010](../docs/adr/0010-compose-apps.md)):

- The service named `app` serves the app; set `"service"` in `pixel-atelier.json` if it has another name. Only that service gets `PORT`, the settings and the published port.
- The factory drops other services' host ports and fixed container names, so a preview and the live app run side by side. Services reach each other by service name.
- The settings can be used as `${NAME}` in `compose.yaml`, for example to give a database its password.
- A preview's volumes are removed with it. A live app's volumes stay across deploys and relaunches, and are removed when you delete its project.
- It needs Compose 2.24.4 or newer (Docker's apt packages are).

## GitHub token

The factory creates a repository for each new app, pushes the work, and opens and merges a pull request for each run. Agents on the VM also get this token as `GH_TOKEN` for `gh`.

Create a **fine-grained personal access token** (GitHub → Settings → Developer settings → Fine-grained tokens):

- **Resource owner:** the account or organization in `GITHUB_OWNER`. A separate organization just for the factory's apps limits what a misled agent could reach. An organization may need to approve the token before it works.
- **Repository access:** **All repositories**. The factory creates new repositories, and a token limited to selected repositories only covers repositories that already exist. With a factory-only organization, "all" means only the factory's apps.
- **Repository permissions:**

  | Permission           | Access         | Why                                                                   |
  | -------------------- | -------------- | --------------------------------------------------------------------- |
  | Administration       | Read and write | Create a repository for each new app                                  |
  | Contents             | Read and write | Merge pull requests; push over HTTPS when an agent uses `gh` or `git` |
  | Pull requests        | Read and write | Open, update and read pull requests                                   |
  | Metadata             | Read           | Required by GitHub for every token (selected automatically)           |
  | Workflows (optional) | Read and write | Only if agents push GitHub Actions workflow files over HTTPS          |

- **Expiration:** pick one you will remember, for example 90 days. To replace the token, overwrite `github_token` and restart the orchestrator:

  ```bash
  systemctl --user restart pixel-atelier-orchestrator
  ```

If a GitHub call is refused, GitHub's response has an `X-Accepted-GitHub-Permissions` header that names the permission it wanted; the orchestrator's log shows the error. Fine-grained tokens can't act on repositories where you are only an outside collaborator. Details and sources: [research note](../docs/research/2026-12-05-github-token-permissions.md).

The SSH key pushes and clones. Your own key, or any key added to your own GitHub account, reaches every repository you can. To keep it to the factory's apps, add it to a separate GitHub account that is a member of the factory's organization only.

## Updating the factory

```bash
cd ~/pixel-atelier && git pull && pnpm install && pnpm build
systemctl --user restart pixel-atelier-orchestrator pixel-atelier-web
```

Runs that were working pick up where they stopped. Previews and apps keep running.

Or pull, then run `deploy/vm/install.sh` and answer yes to "Build again": it rebuilds and restarts the services.

## Other ways to run it

- **Everything in containers** ([compose.yaml](compose.yaml), `SANDBOX=docker`): the orchestrator, dashboard and Postgres run in compose, and each agent runs in its own locked-down runner container (`images/factory-runner`) without the Docker socket or your credentials. Apps run from their manifest's start command in the runner image, not from their `Dockerfile`. Its settings go in `deploy/.env` (from `deploy/.env.example`) and its secrets in `deploy/secrets/`, with the same file names as above. This is the isolated setup from ADR-0005; the VM uses the setup above instead (ADR-0009).
- **On a laptop** (`SANDBOX=local`): agents may only run an allow-list of commands, and apps run as plain processes (ADR-0008). For apps from their `Dockerfile` there too, set `APPS=dockerfile`.

  ```bash
  pnpm install && pnpm build
  SANDBOX=local RUNTIME=fake pnpm --filter @pixel-atelier/orchestrator start
  pnpm --filter @pixel-atelier/web dev     # http://localhost:3000, proxies /api to :4000
  ```

  This uses file-backed PGlite in `./data` and an in-memory queue, and the scripted fake agents build a small demo app.

  The orchestrator's `start` and `dev` scripts also read settings from a `.env` at the repository root, if there is one (gitignored). Variables set in the shell win over it.

  **Opening previews from other machines on your LAN.** Preview and app containers already listen on all interfaces. Only their links say `localhost`, because `PUBLIC_HOST` defaults to it. Put your machine's LAN IP in `.env`, for example `PUBLIC_HOST=192.168.1.20` (on a Mac: `ipconfig getifaddr en0`), and restart the orchestrator. New previews then link to that IP, and the dashboard is on `http://<that IP>:3000`. Previews that are already running keep their old link until they restart. If macOS's firewall is on, allow incoming connections for Docker and node. The IP changes when you switch networks, so update `.env` when it does. There is no login, so anyone on the same network can open the dashboard and previews: do this only on a network you trust. With `SANDBOX=local` and no `APPS=dockerfile`, apps run as plain processes, and other machines reach one only if it listens on `0.0.0.0`.

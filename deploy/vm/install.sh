#!/usr/bin/env bash
# Sets up PixelAtelier on a fresh Debian or Ubuntu VM, or checks an existing setup.
# See deploy/README.md. Safe to run again: each step checks first and only fixes what's missing.
#
#   ~/pixel-atelier/deploy/vm/install.sh            # set up, asking where needed
#   ~/pixel-atelier/deploy/vm/install.sh --check    # only report what's done and what's missing
#
# Run it as your own user (not root). It uses sudo to install packages.
set -euo pipefail

CHECK=0
case "${1:-}" in
  --check) CHECK=1 ;;
  '') ;;
  -h | --help)
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  *)
    echo "Unknown option: $1 (try --help)" >&2
    exit 2
    ;;
esac

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
CONFIG="$HOME/.config/pixel-atelier"
ENV_FILE="$CONFIG/factory.env"
SECRETS="$CONFIG/secrets"
UNITS="$HOME/.config/systemd/user"
NODE_MAJOR=24
export PATH="$HOME/.local/bin:$PATH"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# ---------------------------------------------------------------- output and prompts

if [ -t 1 ]; then
  B=$'\e[1m' G=$'\e[32m' Y=$'\e[33m' R=$'\e[31m' N=$'\e[0m'
else
  B='' G='' Y='' R='' N=''
fi
PROBLEMS=0
NOTES=()

title() { printf '\n%s== %s%s\n' "$B" "$1" "$N"; }
ok() { printf '  %s✓%s %s\n' "$G" "$N" "$1"; }
todo() { printf '  %s•%s %s\n' "$Y" "$N" "$1"; }
bad() {
  printf '  %s✗%s %s\n' "$R" "$N" "$1"
  PROBLEMS=$((PROBLEMS + 1))
}
note() { NOTES+=("$1"); }
die() {
  printf '\n%sStopped:%s %s\n' "$R" "$N" "$1" >&2
  exit 1
}

# Answers come from the terminal (fd 3), or from standard input when there is none.
if (: </dev/tty) 2>/dev/null; then exec 3</dev/tty; else exec 3<&0; fi

# ask "Question" default → prints the answer (the default on Enter or no input).
ask() {
  local answer=''
  read -r -p "  $1${2:+ [$2]}: " answer <&3 || true
  printf '%s' "${answer:-${2:-}}"
}
# confirm "Question" y|n → true for yes. No input at all counts as no.
confirm() {
  local hint='y/N' answer=''
  [ "${2:-n}" = y ] && hint='Y/n'
  read -r -p "  $1 ($hint): " answer <&3 || return 1
  answer="${answer:-${2:-n}}"
  [[ "$answer" =~ ^[Yy] ]]
}
# secret "Prompt" → reads without showing what's typed.
secret() {
  local value=''
  read -r -s -p "  $1: " value <&3 || true
  printf '\n' >&2
  printf '%s' "$value"
}

# Runs the fix for a step unless --check. Returns 1 in --check mode.
fixing() {
  if [ "$CHECK" = 1 ]; then
    bad "to do: $1"
    return 1
  fi
  todo "$1"
}

has() { command -v "$1" >/dev/null 2>&1; }

# ---------------------------------------------------------------- 1. this machine

title "This machine"
[ "$(id -u)" != 0 ] || die "run this as your own user, not root. It uses sudo when it needs to."
[ -r /etc/os-release ] || die "can't tell which Linux this is (no /etc/os-release)."
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}" in
  ubuntu | debian) DISTRO="$ID" ;;
  *) die "this script supports Debian and Ubuntu; this is ${PRETTY_NAME:-unknown}." ;;
esac
ok "${PRETTY_NAME:-$ID} ($(dpkg --print-architecture))"
if [ "$CHECK" = 0 ]; then
  sudo -v || die "sudo didn't work. Your user needs sudo to install packages."
fi
ok "running as $USER"

if [ "$REPO" != "$HOME/pixel-atelier" ]; then
  if [ -e "$HOME/pixel-atelier" ] && [ "$(cd "$HOME/pixel-atelier" && pwd -P)" = "$(cd "$REPO" && pwd -P)" ]; then
    ok "code at $REPO (linked from ~/pixel-atelier)"
  elif [ -e "$HOME/pixel-atelier" ]; then
    die "the services expect the code at ~/pixel-atelier, which is something else. Move this checkout there."
  elif fixing "the services expect the code at ~/pixel-atelier: linking it to $REPO"; then
    ln -s "$REPO" "$HOME/pixel-atelier"
    ok "$HOME/pixel-atelier → $REPO"
  fi
else
  ok "code at ~/pixel-atelier"
fi

# ---------------------------------------------------------------- 2. tools

title "Tools"
APT_UPDATED=0
apt_install() {
  if [ "$APT_UPDATED" = 0 ]; then
    sudo apt-get update -qq
    APT_UPDATED=1
  fi
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@" >/dev/null
}

BASICS=(ca-certificates curl git openssh-client openssl lsof wget)
missing=()
for p in "${BASICS[@]}"; do
  dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p")
done
if [ "${#missing[@]}" = 0 ]; then
  ok "basic tools (curl, git, ssh, openssl, lsof)"
elif fixing "installing ${missing[*]}"; then
  apt_install "${missing[@]}"
  ok "basic tools installed"
fi

# Docker Engine with the compose plugin, from Docker's apt repository.
if has docker && docker compose version >/dev/null 2>&1; then
  ok "Docker $(docker --version | sed -E 's/^Docker version ([^,]+).*/\1/'), $(docker compose version --short 2>/dev/null || echo compose)"
elif has docker && sudo docker compose version >/dev/null 2>&1; then
  ok "Docker with compose (your user can't use it yet: see below)"
elif fixing "installing Docker Engine and the compose plugin"; then
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL "https://download.docker.com/linux/$DISTRO/gpg" -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  suite="$VERSION_CODENAME"
  [ "$DISTRO" = ubuntu ] && suite="${UBUNTU_CODENAME:-$VERSION_CODENAME}"
  sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/$DISTRO
Suites: $suite
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  APT_UPDATED=0
  apt_install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  ok "Docker installed"
fi

# Your user in the docker group, so the factory (and its agents) can use Docker.
# A new group applies to processes started after a reboot (or a new login).
in_group() { grep -qx docker <<<"$(tr ' ' '\n' <<<"$1")"; }
DOCKER_GROUP_NEW=0
if in_group "$(id -nG)"; then
  ok "$USER is in the docker group"
elif in_group "$(id -nG "$USER")"; then
  DOCKER_GROUP_NEW=1
  todo "$USER was added to the docker group; it applies after a reboot"
elif fixing "adding $USER to the docker group"; then
  sudo usermod -aG docker "$USER"
  DOCKER_GROUP_NEW=1
  ok "added $USER to the docker group"
fi
if [ "$DOCKER_GROUP_NEW" = 1 ]; then
  note "Reboot the VM once (sudo reboot) so you and the factory can use Docker, then run this script again to finish."
fi
# Docker commands in this script: directly if the group already applies, else through sudo.
dk() {
  if docker info >/dev/null 2>&1; then docker "$@"; else sudo docker "$@"; fi
}

# Node.js 24 from NodeSource, installed system-wide so the services find it.
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if has node && [ "$(node_major)" -ge "$NODE_MAJOR" ]; then
  ok "Node.js $(node -v) at $(command -v node)"
elif fixing "installing Node.js $NODE_MAJOR"; then
  tmp="$(mktemp)"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" -o "$tmp"
  sudo -E bash "$tmp" >/dev/null 2>&1 || die "adding the NodeSource repository failed"
  rm -f "$tmp"
  APT_UPDATED=1
  apt_install nodejs
  hash -r
  ok "Node.js $(node -v)"
fi

# pnpm through Corepack, at the version pinned in package.json.
pnpm_version() { (cd "$REPO" && pnpm --version) 2>/dev/null; }
if has pnpm && [ -n "$(pnpm_version)" ]; then
  ok "pnpm $(pnpm_version) (Corepack)"
elif ! has corepack; then
  bad "pnpm needs Node.js first"
elif fixing "turning on Corepack for pnpm"; then
  sudo corepack enable
  hash -r
  ok "pnpm $(pnpm_version) (Corepack)"
fi

# GitHub CLI, from GitHub's apt repository. Agents use it with the factory's token.
if has gh; then
  ok "GitHub CLI $(gh --version | head -1 | awk '{print $3}')"
elif fixing "installing the GitHub CLI"; then
  sudo mkdir -p -m 755 /etc/apt/keyrings
  tmp="$(mktemp)"
  wget -nv -O "$tmp" https://cli.github.com/packages/githubcli-archive-keyring.gpg
  # shellcheck disable=SC2024 # the user reads its own temp file
  sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg >/dev/null <"$tmp"
  rm -f "$tmp"
  sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" |
    sudo tee /etc/apt/sources.list.d/github-cli.list >/dev/null
  APT_UPDATED=0
  apt_install gh
  ok "GitHub CLI installed"
fi

# Claude Code, with Anthropic's native installer (to ~/.local/bin/claude).
if has claude; then
  ok "Claude Code $(claude --version 2>/dev/null | awk '{print $1}')"
elif fixing "installing Claude Code"; then
  curl -fsSL https://claude.ai/install.sh | bash
  hash -r
  has claude || die "Claude Code didn't install. Try: curl -fsSL https://claude.ai/install.sh | bash"
  ok "Claude Code $(claude --version 2>/dev/null | awk '{print $1}')"
fi

# Keep the factory's services running after you log out.
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = yes ]; then
  ok "services keep running after you log out"
elif fixing "letting services run after you log out"; then
  sudo loginctl enable-linger "$USER" || bad "loginctl enable-linger failed (is systemd running?)"
fi

# ---------------------------------------------------------------- 3. build

title "Build"
built() {
  [ -d "$REPO/node_modules" ] && [ -f "$REPO/apps/orchestrator/dist/main.js" ] && [ -d "$REPO/apps/web/.next" ]
}
REBUILT=0
if [ "$CHECK" = 1 ]; then
  if built; then ok "built"; else bad "not built yet"; fi
elif has pnpm; then
  if built && ! confirm "Already built. Build again (after pulling new code)?" n; then
    ok "built"
  else
    todo "installing packages and building (a few minutes)"
    log="$(mktemp -t pixel-atelier-build.XXXXXX)"
    (cd "$REPO" && pnpm install --frozen-lockfile && pnpm build) >"$log" 2>&1 ||
      die "the build failed. See $log"
    rm -f "$log"
    REBUILT=1
    ok "built"
  fi
  # QA's headless browser, with the system libraries it needs.
  if ls -d "$HOME"/.cache/ms-playwright/chromium* >/dev/null 2>&1 && [ "$REBUILT" = 0 ]; then
    ok "QA's browser (Chromium)"
  else
    todo "installing QA's browser (Chromium)"
    (cd "$REPO" && pnpm --filter @pixel-atelier/orchestrator exec playwright-core install --with-deps chromium) >/dev/null ||
      bad "installing Chromium failed. Run: cd ~/pixel-atelier/apps/orchestrator && npx playwright-core install --with-deps chromium"
    ok "QA's browser (Chromium)"
  fi
fi

# ---------------------------------------------------------------- 4. settings

title "Settings ($ENV_FILE)"
get_env() { sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -1; }
set_env() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  if grep -q "^$key=" "$ENV_FILE"; then
    awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k {print k "=" v; next} {print}' "$ENV_FILE" >"$tmp"
  else
    cat "$ENV_FILE" >"$tmp"
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  cat "$tmp" >"$ENV_FILE"
  rm -f "$tmp"
}

if [ -f "$ENV_FILE" ]; then
  ok "settings file exists"
elif fixing "creating the settings file"; then
  mkdir -p "$CONFIG"
  chmod 700 "$CONFIG"
  install -m 600 "$REPO/deploy/vm/factory.env.example" "$ENV_FILE"
  ok "created from factory.env.example"
fi

if [ -f "$ENV_FILE" ]; then
  [ "$(stat -c %a "$ENV_FILE")" = 600 ] || { [ "$CHECK" = 0 ] && chmod 600 "$ENV_FILE"; }

  # The database password: random, and the same in DATABASE_URL.
  pw="$(get_env POSTGRES_PASSWORD)"
  if [ -n "$pw" ] && [ "$pw" != change-me ]; then
    ok "database password set"
  elif fixing "choosing a random database password"; then
    pw="$(openssl rand -hex 24)"
    set_env POSTGRES_PASSWORD "$pw"
    set_env DATABASE_URL "postgres://pixel:$pw@127.0.0.1:5432/pixel"
    ok "database password set"
  fi
  if [ "$CHECK" = 0 ] && [ "$(get_env DATABASE_URL)" != "postgres://pixel:$pw@127.0.0.1:5432/pixel" ]; then
    set_env DATABASE_URL "postgres://pixel:$pw@127.0.0.1:5432/pixel"
  fi

  host="$(get_env PUBLIC_HOST)"
  lan_ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  if [ "$CHECK" = 1 ]; then
    if [ -n "$host" ] && [ "$host" != 192.168.1.50 ]; then ok "address: $host"; else bad "address (PUBLIC_HOST) not set"; fi
  else
    [ "$host" = 192.168.1.50 ] && [ -n "$lan_ip" ] && host="$lan_ip"
    echo "  The VM's address on your network. Links to previews and apps use it."
    while :; do
      host="$(ask "VM address" "${host:-$lan_ip}")"
      [[ "$host" =~ ^[A-Za-z0-9.-]+$ ]] && break
      echo "  Use an IP address or a host name, e.g. 192.168.1.50."
    done
    set_env PUBLIC_HOST "$host"
    ok "address: $host"
  fi

  owner="$(get_env GITHUB_OWNER)"
  if [ "$CHECK" = 1 ]; then
    if [ -n "$owner" ]; then ok "GitHub owner: $owner"; else bad "GitHub owner (GITHUB_OWNER) not set"; fi
  else
    echo "  The GitHub account or organization the factory creates app repositories in."
    while :; do
      owner="$(ask "GitHub owner" "$owner")"
      [[ "$owner" =~ ^[A-Za-z0-9-]*$ ]] && break
      echo "  Letters, digits and dashes only."
    done
    set_env GITHUB_OWNER "$owner"
    is_org="$(get_env GITHUB_OWNER_IS_ORG)"
    if [ -n "$owner" ]; then
      if confirm "Is $owner an organization?" "$([ "$is_org" = true ] && echo y || echo n)"; then
        set_env GITHUB_OWNER_IS_ORG true
      else
        set_env GITHUB_OWNER_IS_ORG false
      fi
      ok "GitHub owner: $owner ($([ "$(get_env GITHUB_OWNER_IS_ORG)" = true ] && echo organization || echo personal account))"
    else
      todo "no GitHub owner: work stays in the factory's own git copy"
    fi
  fi
fi

# ---------------------------------------------------------------- 5. secrets

title "Secrets ($SECRETS)"
if [ "$CHECK" = 0 ]; then
  mkdir -p "$SECRETS"
  chmod 700 "$SECRETS"
fi
save_secret() {
  (umask 077 && printf '%s\n' "$2" >"$SECRETS/$1")
}
# Calls GitHub with the token from a file, without the token on the command line.
gh_api() {
  curl -sS -o "$2" -w '%{http_code}' -K - <<EOF
url = "https://api.github.com$1"
header = "Authorization: Bearer $(cat "$SECRETS/github_token")"
header = "Accept: application/vnd.github+json"
header = "X-GitHub-Api-Version: 2022-11-28"
EOF
}

# Encryption key for each app's settings.
if [ -s "$SECRETS/secrets_key" ]; then
  ok "app settings key"
elif fixing "creating the app settings key"; then
  (umask 077 && openssl rand -hex 32 >"$SECRETS/secrets_key")
  ok "app settings key"
fi

# SSH key for git push and clone: your own default key (linked), or one just for the factory.
KEY="$SECRETS/git_ssh_key"
key_name() {
  if [ -L "$KEY" ]; then
    printf 'your %s' "$(readlink "$KEY" | sed "s|^$HOME|~|")"
  else
    printf 'the factory'"'"'s own key'
  fi
}
public_key() { cat "$(readlink -f "$KEY").pub" 2>/dev/null || ssh-keygen -y -f "$KEY"; }
if [ -s "$KEY" ]; then
  ok "git SSH key: $(key_name)"
elif fixing "no git SSH key yet"; then
  own=''
  for k in id_ed25519 id_ecdsa id_rsa; do
    if [ -s "$HOME/.ssh/$k" ]; then
      own="$HOME/.ssh/$k"
      break
    fi
  done
  if [ -n "$own" ] && ! ssh-keygen -y -P '' -f "$own" >/dev/null 2>&1; then
    echo "  ${own/#$HOME/\~} has a passphrase, so the factory can't use it unattended."
    own=''
  fi
  if [ -n "$own" ]; then
    echo "  You have an SSH key: ${own/#$HOME/\~}. The factory can push with it."
    echo "  It reaches every repository your GitHub account can. A separate key can be"
    echo "  limited to the factory's apps (deploy/README.md#github-token)."
    if confirm "Use your key?" y; then
      ln -s "$own" "$KEY"
    fi
  fi
  if [ ! -e "$KEY" ]; then
    ssh-keygen -q -t ed25519 -N '' -C "pixel-atelier@$(hostname)" -f "$KEY"
  fi
  ok "git SSH key: $(key_name)"
fi
if [ -s "$KEY" ]; then
  ssh_test() {
    ssh -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes \
      -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 -T git@github.com 2>&1 || true
  }
  who="$(ssh_test | sed -n 's/^Hi \([^!]*\)!.*/\1/p')"
  if [ -n "$who" ]; then
    ok "GitHub accepts the SSH key (as $who)"
  elif [ "$CHECK" = 1 ]; then
    bad "GitHub doesn't accept the SSH key yet"
  else
    echo
    echo "  Add this public key to GitHub (Settings → SSH and GPG keys → New SSH key):"
    echo
    echo "    $(public_key)"
    echo
    while :; do
      if ! confirm "Added it? Check now" y; then
        todo "skipped: run this script again after adding the key"
        note "Add the SSH key to GitHub, then run this script again: $(public_key)"
        break
      fi
      who="$(ssh_test | sed -n 's/^Hi \([^!]*\)!.*/\1/p')"
      if [ -n "$who" ]; then
        ok "GitHub accepts the SSH key (as $who)"
        break
      fi
      echo "  GitHub doesn't accept it yet. It can take a few seconds."
    done
  fi
fi

# Fine-grained GitHub token: repositories and pull requests.
check_github_token() {
  local body code login
  body="$(mktemp)"
  code="$(gh_api /user "$body" || true)"
  if [ "$code" != 200 ]; then
    bad "GitHub refused the token (HTTP $code). Make a new one: see deploy/README.md#github-token"
    rm -f "$body"
    return 1
  fi
  login="$(sed -n 's/^ *"login": *"\([^"]*\)".*/\1/p' "$body" | head -1)"
  ok "GitHub token works (as $login)"
  owner="$(get_env GITHUB_OWNER)"
  if [ -n "$owner" ]; then
    local path="/users/$owner"
    [ "$(get_env GITHUB_OWNER_IS_ORG)" = true ] && path="/orgs/$owner"
    code="$(gh_api "$path" "$body" || true)"
    if [ "$code" = 200 ]; then
      ok "the token can see $owner"
    else
      bad "the token can't see $owner (HTTP $code). Check the token's resource owner."
    fi
  fi
  rm -f "$body"
}
if [ -s "$SECRETS/github_token" ]; then
  check_github_token || true
  if [ "$CHECK" = 0 ] && confirm "Replace the GitHub token?" n; then
    rm -f "$SECRETS/github_token"
  fi
fi
if [ ! -s "$SECRETS/github_token" ]; then
  if fixing "no GitHub token yet"; then
    echo "  Make a fine-grained token as in deploy/README.md#github-token, then paste it."
    echo "  (Nothing shows while you paste. Press Enter alone to skip.)"
    token="$(secret "GitHub token")"
    if [ -n "$token" ]; then
      save_secret github_token "$token"
      unset token
      check_github_token || true
    else
      todo "skipped: without it, work stays in the factory's own git copy"
    fi
  fi
fi

# Claude: a long-lived token for your subscription, or your `claude` login on this VM.
if [ -s "$SECRETS/claude_oauth_token" ]; then
  ok "Claude token saved"
  if [ "$CHECK" = 0 ] && confirm "Replace the Claude token?" n; then
    rm -f "$SECRETS/claude_oauth_token"
  fi
fi
if [ ! -s "$SECRETS/claude_oauth_token" ]; then
  if [ -s "$HOME/.claude/.credentials.json" ]; then
    ok "no Claude token; agents use your claude login on this VM"
  elif fixing "no Claude token or login yet"; then
    if has claude && confirm "Make a Claude token now (opens a sign-in link)?" y; then
      echo "  Follow the link, approve, then copy the token claude prints."
      claude setup-token <&3 || true
      echo "  Paste the token (nothing shows while you paste; Enter alone skips)."
      token="$(secret "Claude token")"
      if [ -n "$token" ]; then
        save_secret claude_oauth_token "$token"
        unset token
        ok "Claude token saved"
      else
        todo "skipped"
      fi
    fi
    [ -s "$SECRETS/claude_oauth_token" ] ||
      note "Agents need Claude: run this script again to add a token, or run claude and sign in."
  fi
fi

# ---------------------------------------------------------------- 6. database

title "Database"
COMPOSE=(compose -f "$REPO/deploy/vm/compose.yaml" --env-file "$ENV_FILE")
pg_health() { dk inspect -f '{{.State.Health.Status}}' pixel-atelier-postgres-1 2>/dev/null || true; }
if ! has docker; then
  bad "needs Docker"
elif [ "$(pg_health)" = healthy ]; then
  ok "Postgres is running"
elif fixing "starting Postgres"; then
  dk "${COMPOSE[@]}" up -d --quiet-pull >/dev/null || true
  for _ in $(seq 1 60); do
    [ "$(pg_health)" = healthy ] && break
    sleep 1
  done
  if [ "$(pg_health)" = healthy ]; then ok "Postgres is running"; else bad "Postgres didn't start. See: docker compose -f deploy/vm/compose.yaml logs"; fi
fi

# ---------------------------------------------------------------- 7. services

title "Services"
SERVICES=(pixel-atelier-orchestrator pixel-atelier-web)
user_systemd() { systemctl --user "$@"; }
if ! user_systemd show-environment >/dev/null 2>&1; then
  bad "can't reach your systemd user manager. Log in over SSH as $USER (not su), then run this again."
elif [ "$DOCKER_GROUP_NEW" = 1 ]; then
  todo "not started yet: reboot first, then run this script again"
else
  changed=0
  for s in "${SERVICES[@]}"; do
    if ! cmp -s "$REPO/deploy/vm/$s.service" "$UNITS/$s.service"; then
      if fixing "installing $s.service"; then
        mkdir -p "$UNITS"
        cp "$REPO/deploy/vm/$s.service" "$UNITS/"
        changed=1
      fi
    fi
  done
  [ "$changed" = 1 ] && user_systemd daemon-reload
  for s in "${SERVICES[@]}"; do
    [ -f "$UNITS/$s.service" ] || continue
    if user_systemd is-active --quiet "$s"; then
      if [ "$CHECK" = 0 ] && { [ "$REBUILT" = 1 ] || [ "$changed" = 1 ]; }; then
        user_systemd restart "$s"
        ok "$s restarted"
      else
        ok "$s is running"
      fi
    elif fixing "starting $s"; then
      user_systemd enable --now "$s" >/dev/null 2>&1 || true
      sleep 2
      if user_systemd is-active --quiet "$s"; then
        ok "$s started"
      else
        bad "$s didn't start. Logs: journalctl --user -u $s -n 50"
      fi
    fi
  done

  # Wait for the API and the dashboard to answer.
  if user_systemd is-active --quiet pixel-atelier-web; then
    for _ in $(seq 1 30); do
      curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 && break
      sleep 1
    done
    if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
      ok "dashboard answers at http://$(get_env PUBLIC_HOST):3000"
    else
      bad "the dashboard doesn't answer. Logs: journalctl --user -u pixel-atelier-orchestrator -u pixel-atelier-web -n 50"
    fi
  fi
fi

# ---------------------------------------------------------------- done

title "Done"
for n in "${NOTES[@]}"; do todo "$n"; done
if [ "$PROBLEMS" = 0 ] && [ "${#NOTES[@]}" = 0 ]; then
  ok "all set. Open http://$(get_env PUBLIC_HOST):3000 and start a small run."
  echo "  Firewall: allow ports 3000 and 41000-41999 from your LAN only (deploy/README.md, step 1)."
elif [ "$CHECK" = 1 ]; then
  echo "  Run it without --check to fix what's missing."
fi
[ "$PROBLEMS" = 0 ]

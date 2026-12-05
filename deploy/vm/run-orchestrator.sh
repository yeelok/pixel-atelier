#!/bin/sh
# Starts the orchestrator on the factory VM, where agents run on the VM itself in Claude's auto
# mode and apps run from their own Dockerfile (SANDBOX=host, ADR-0009). Started by
# pixel-atelier-orchestrator.service; settings come from factory.env.
set -eu
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
SECRETS="${PA_SECRETS_DIR:-$HOME/.config/pixel-atelier/secrets}"
export SANDBOX=host
export DATA_DIR="${DATA_DIR:-$HOME/.local/share/pixel-atelier}"
mkdir -p "$DATA_DIR"

# Each secret is a file; one that is missing or empty leaves that integration off.
use() {
  if [ -s "$SECRETS/$2" ]; then export "$1=$SECRETS/$2"; fi
}
use CLAUDE_OAUTH_TOKEN_FILE claude_oauth_token
use GIT_SSH_KEY_FILE git_ssh_key
use GITHUB_TOKEN_FILE github_token
use SECRETS_KEY_FILE secrets_key

# Agents' gh uses the same fine-grained token; gh takes those from GH_TOKEN.
if [ -s "$SECRETS/github_token" ]; then
  GH_TOKEN="$(cat "$SECRETS/github_token")"
  export GH_TOKEN
  export LOCAL_INHERIT_ENV="${LOCAL_INHERIT_ENV:+$LOCAL_INHERIT_ENV,}GH_TOKEN"
fi

cd "$REPO/apps/orchestrator"
exec node dist/main.js

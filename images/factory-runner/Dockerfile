# Runner image for agents, previews, deployed apps and checks (NFR-007).
# One image for all of them keeps the toolchain identical between build, QA and deploy.
#
#   docker build -t pixel-atelier-runner:latest images/factory-runner
#
# Versions are pinned and at least two weeks old when chosen (CLAUDE.md).
ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE}

ARG CLAUDE_CODE_VERSION=2.1.328
ARG PLAYWRIGHT_VERSION=1.65.1

ENV DEBIAN_FRONTEND=noninteractive \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    # The orchestrator pins the CLI version; never self-update inside a run.
    DISABLE_AUTOUPDATER=1 \
    CI=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git jq ripgrep procps python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

RUN corepack enable \
 && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" "playwright@${PLAYWRIGHT_VERSION}" \
 && npm cache clean --force \
 && playwright install --with-deps chromium \
 && chmod -R a+rX "${PLAYWRIGHT_BROWSERS_PATH}" \
 && rm -rf /var/lib/apt/lists/*

# Workspaces are bind-mounted from the host and owned by the orchestrator's user.
RUN git config --system safe.directory '*' \
 && git config --system init.defaultBranch main \
 && mkdir -p /workspace && chown node:node /workspace

# uid/gid 1000 (`node`): matches the orchestrator user, so both can write workspaces.
USER node
WORKDIR /workspace
CMD ["bash"]

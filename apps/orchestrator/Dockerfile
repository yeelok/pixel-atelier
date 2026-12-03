# Orchestrator image. Build from the repo root:
#   docker build -f apps/orchestrator/Dockerfile -t pixel-atelier-orchestrator .
ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS build
ENV CI=1 TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm turbo run build --filter=@pixel-atelier/orchestrator...

FROM ${NODE_IMAGE}
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git openssh-client \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=build --chown=node:node /app /app
# Headless Chromium for QA evidence (screenshots of the app under test).
RUN /app/apps/orchestrator/node_modules/.bin/playwright-core install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/*
# Same uid as the runner containers so both can write run workspaces.
USER node
WORKDIR /app/apps/orchestrator
EXPOSE 4000
CMD ["node", "dist/main.js"]

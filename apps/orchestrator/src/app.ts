import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { GitHubProvider, type GitProvider } from '@pixel-atelier/git';
import {
  CliRuntime,
  FakeRuntime,
  LocalLauncher,
  type Launcher,
  type ModelRuntime,
} from '@pixel-atelier/runtime';
import Docker from 'dockerode';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { AgentRoster } from './agents/roster.js';
import { readSecretFile, type Config } from './config.js';
import { connectPostgres, type Db } from './db/client.js';
import { Store } from './db/store.js';
import { fakeAgentScript } from './dev/fake-agents.js';
import { EventBus } from './events/bus.js';
import { buildServer } from './http/server.js';
import { NotFoundError, PipelineEngine } from './pipeline/engine.js';
import type { ContainerManager } from './sandbox/containers.js';
import { DockerContainers, DockerLauncher, type DockerSandboxOptions } from './sandbox/docker.js';
import { DockerfileContainers } from './sandbox/dockerfile.js';
import { LocalContainers } from './sandbox/local.js';
import { PgBossQueue } from './scheduler/pgboss-queue.js';
import { InMemoryQueue, type JobQueue } from './scheduler/queue.js';
import { DeployService } from './services/deploy.js';
import { PortAllocator } from './services/ports.js';
import { PreviewService } from './services/preview.js';
import { SecretBox, SecretsService } from './services/secrets.js';
import { AgentInvoker } from './stages/agents.js';
import { FactoryExecutor } from './stages/executor.js';
import { UsageState } from './usage/usage.js';
import { Watchdog } from './watchdog/watchdog.js';
import { GitService } from './workspace/git.js';
import { ProjectService } from './services/projects.js';
import { SettingsService } from './services/settings.js';
import { PlaywrightEvidence, type EvidenceRunner } from './stages/evidence.js';

export type Logger = (
  level: 'info' | 'warn' | 'error',
  msg: string,
  extra?: Record<string, unknown>,
) => void;

export type FactoryOverrides = {
  db?: Db;
  queue?: JobQueue;
  runtime?: ModelRuntime;
  sandbox?: Launcher;
  containers?: ContainerManager;
  provider?: GitProvider | null;
  checkPortFree?: (port: number) => Promise<boolean>;
  /** Runs QA plans; by default headless Chromium via playwright-core. */
  evidence?: EvidenceRunner;
};

/** Build the whole orchestrator from config. Overrides let tests swap infrastructure. */
export async function createFactory(config: Config, log: Logger, overrides: FactoryOverrides = {}) {
  await mkdir(config.dataDir, { recursive: true });
  await mkdir(config.workspacesDir, { recursive: true });
  await mkdir(config.appsDir, { recursive: true });

  // ---------- database + queue ----------
  let db = overrides.db;
  let closeDb: () => Promise<void> = () => Promise.resolve();
  if (!db) {
    if (config.databaseUrl) {
      const pg = await connectPostgres(config.databaseUrl);
      db = pg.db;
      closeDb = () => pg.pool.end();
    } else {
      log('warn', 'DATABASE_URL not set: using PGlite in DATA_DIR (development only)');
      const { connectPglite } = await import('./db/pglite.js');
      const p = await connectPglite(join(config.dataDir, 'pglite'));
      db = p.db;
      closeDb = p.close;
    }
  }
  const store = new Store(db);
  const bus = new EventBus(store, (err) => {
    log('error', 'event bus error', { err: String(err) });
  });
  const queue =
    overrides.queue ??
    (config.databaseUrl
      ? await PgBossQueue.connect(config.databaseUrl, (err) => {
          log('error', 'queue error', { err: String(err) });
        })
      : new InMemoryQueue((err) => {
          log('error', 'queue job failed', { err: String(err) });
        }));

  // ---------- sandbox ----------
  let sandbox = overrides.sandbox;
  let containers = overrides.containers;
  let localContainers: LocalContainers | undefined;
  let dockerLauncher: DockerLauncher | null = null;
  if (!sandbox || !containers) {
    if (config.sandbox === 'docker') {
      const docker = new Docker();
      const opts: DockerSandboxOptions = {
        image: config.runnerImage,
        workspacesDir: config.workspacesDir,
        workspacesHostDir: config.workspacesHostDir,
        appsDir: config.appsDir,
        appsHostDir: config.appsHostDir,
        agentNetwork: config.agentNetwork,
        appsNetwork: config.appsNetwork,
        user: config.runnerUser,
        memoryBytes: config.runnerMemoryBytes,
        nanoCpus: config.runnerNanoCpus,
      };
      dockerLauncher = new DockerLauncher(docker, opts);
      sandbox ??= dockerLauncher;
      containers ??= new DockerContainers(docker, opts);
    } else {
      log(
        'warn',
        config.sandbox === 'host'
          ? 'SANDBOX=host: agents run on this machine in auto mode and can use everything on it'
          : 'SANDBOX=local: agents and apps run unisolated on this machine (development only)',
      );
      sandbox ??= new LocalLauncher([
        'PATH',
        'HOME',
        'USER',
        'LANG',
        'TMPDIR',
        'TERM',
        'SHELL',
        ...config.localInheritEnv,
      ]);
      if (!containers) {
        if (config.apps === 'dockerfile') {
          containers = new DockerfileContainers();
        } else {
          localContainers = new LocalContainers();
          containers = localContainers;
        }
      }
    }
  }

  // ---------- runtime ----------
  let runtime = overrides.runtime;
  if (!runtime) {
    if (config.runtime === 'fake') {
      runtime = new FakeRuntime(fakeAgentScript({ delayMs: config.fakeAgentDelayMs }));
    } else {
      const permissionMode = (
        { docker: 'bypassPermissions', host: 'auto', local: 'acceptEdits' } as const
      )[config.sandbox];
      const auth =
        config.runtime === 'api-key'
          ? {
              mode: 'api-key' as const,
              apiKey: readSecretFile(requireFile(config.apiKeyFile, 'ANTHROPIC_API_KEY_FILE')),
            }
          : {
              mode: 'cli-subscription' as const,
              // On this machine (laptop or factory VM) agents may use its own `claude login`.
              oauthToken: config.oauthTokenFile
                ? secretFileReader(config.oauthTokenFile)
                : config.sandbox !== 'docker'
                  ? null
                  : readSecretFile(requireFile(null, 'CLAUDE_OAUTH_TOKEN_FILE')),
            };
      runtime = new CliRuntime({
        launcher: sandbox,
        auth,
        permissionMode,
        ...(config.model && { defaultModel: config.model }),
      });
    }
  }

  // ---------- services ----------
  const roster = new AgentRoster(bus);
  const usage = new UsageState(store, bus, roster);
  const watchdog = new Watchdog(store, {
    maxSameFailures: config.watchdogSameFailures,
    noProgressMs: config.watchdogNoProgressMs,
    now: () => new Date(),
  });
  const ports = new PortAllocator(
    store,
    config.portRange,
    overrides.checkPortFree ??
      (config.sandbox === 'docker' ? () => Promise.resolve(true) : undefined),
  );
  const git = new GitService({
    reposDir: join(config.dataDir, 'repos'),
    sshKeyFile: config.sshKeyFile,
    knownHostsFile: join(config.dataDir, 'known_hosts'),
    authorName: config.gitAuthorName,
    authorEmail: config.gitAuthorEmail,
  });
  let provider = overrides.provider === undefined ? null : overrides.provider;
  if (overrides.provider === undefined && config.githubTokenFile) {
    if (!config.githubOwner) throw new Error('GITHUB_OWNER is required with GITHUB_TOKEN_FILE');
    provider = new GitHubProvider({
      token: readSecretFile(config.githubTokenFile),
      owner: config.githubOwner,
      ownerIsOrg: config.githubOwnerIsOrg,
    });
  }
  const secrets = new SecretsService(
    store,
    config.secretsKeyFile ? SecretBox.fromText(readSecretFile(config.secretsKeyFile)) : null,
  );
  const preview = new PreviewService({
    store,
    bus,
    ports,
    containers,
    publicHost: config.publicHost,
    healthTimeoutMs: config.previewHealthTimeoutMs,
  });
  const deployer = new DeployService({
    store,
    bus,
    git,
    ports,
    containers,
    secrets,
    appsDir: config.appsDir,
    publicHost: config.publicHost,
    healthTimeoutMs: config.deployHealthTimeoutMs,
  });
  const settings = new SettingsService(store);
  const evidenceDir = join(config.dataDir, 'evidence');
  const questionsDir = join(config.dataDir, 'questions');
  const evidence = overrides.evidence ?? new PlaywrightEvidence(evidenceDir);
  const projects = new ProjectService({
    store,
    bus,
    git,
    containers,
    workspacesDir: config.workspacesDir,
    appsDir: config.appsDir,
    evidenceDir,
    questionsDir,
  });
  const agents = new AgentInvoker({
    runtime,
    roster,
    bus,
    store,
    watchdog,
    defaultTimeoutMs: config.agentTimeoutMs,
  });
  const executor = new FactoryExecutor({
    store,
    bus,
    roster,
    watchdog,
    agents,
    sandbox,
    git,
    provider,
    preview,
    deployer,
    secrets,
    settings,
    evidence,
    appsFromDockerfile: containers.kind === 'dockerfile',
    questionsDir,
    workspacesDir: config.workspacesDir,
    log,
  });
  const engine = new PipelineEngine({
    store,
    bus,
    queue,
    executor,
    usage,
    watchdog,
    hooks: [preview],
    settings,
    concurrency: config.concurrency,
    log,
  });

  const server = buildServer({
    store,
    engine,
    bus,
    roster,
    usage,
    queue,
    runtimeMode: runtime.mode,
    concurrency: config.concurrency,
    publicHost: config.publicHost,
    hasCode: async (p) => p.repoUrl !== null || (await git.hasMirror(p.id)),
    settings,
    projects,
    apps: deployer,
    evidenceDir,
    questionsDir,
    onError: (err, url) => {
      const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : null;
      log('error', 'request failed', {
        url,
        err: err instanceof Error ? err.message : String(err),
        ...(cause && { cause }),
      });
    },
    extend: (app) => {
      secretRoutes(app, store, secrets);
    },
  });

  return {
    config,
    store,
    bus,
    queue,
    engine,
    roster,
    usage,
    git,
    containers,
    server,
    runtime,
    settings,
    async start(
      opts: { listen?: boolean; watchdogIntervalMs?: number; relaunchApps?: boolean } = {},
    ) {
      if (dockerLauncher) {
        await dockerLauncher.ensureNetworks();
        const removed = await dockerLauncher.cleanupOrphans();
        if (removed) log('info', 'removed orphaned runner containers', { removed });
      }
      await engine.start(
        opts.watchdogIntervalMs !== undefined
          ? { watchdogIntervalMs: opts.watchdogIntervalMs }
          : {},
      );
      if (opts.listen !== false) {
        await server.listen({ host: config.host, port: config.port });
        log('info', 'orchestrator listening', {
          host: config.host,
          port: config.port,
          runtime: runtime.mode,
        });
      }
      if (opts.relaunchApps !== false) {
        deployer
          .relaunchStopped((msg, data) => {
            log('info', msg, data);
          })
          .catch((err: unknown) => {
            log('error', 'relaunching apps failed', { err: String(err) });
          });
      }
    },
    async stop() {
      await server.close();
      await engine.shutdown();
      await closeDb();
      localContainers?.stopAll();
    },
  };
}

/**
 * Read a secret file once now, so a missing file still stops startup, then again on every
 * call, so a replaced token (e.g. a new `claude setup-token`) is used without a restart.
 */
function secretFileReader(path: string): () => string {
  readSecretFile(path);
  return () => readSecretFile(path);
}

function requireFile(path: string | null, name: string): string {
  if (!path) throw new Error(`${name} is required for this runtime`);
  return path;
}

function secretRoutes(app: FastifyInstance, store: Store, secrets: SecretsService): void {
  const Params = z.object({ id: z.string() });
  const ensureProject = async (id: string) => {
    if (!(await store.getProject(id))) throw new NotFoundError('project not found');
  };
  app.get('/api/projects/:id/secrets', async (req) => {
    const { id } = Params.parse(req.params);
    await ensureProject(id);
    return { enabled: secrets.enabled, names: await secrets.names(id) };
  });
  app.put('/api/projects/:id/secrets/:name', async (req, reply) => {
    const p = z.object({ id: z.string(), name: z.string() }).parse(req.params);
    const body = z.object({ value: z.string().max(20_000) }).parse(req.body);
    await ensureProject(p.id);
    try {
      await secrets.set(p.id, p.name, body.value);
    } catch (err) {
      return reply.status(400).send({ error: (err as Error).message });
    }
    return { ok: true };
  });
  app.delete('/api/projects/:id/secrets/:name', async (req) => {
    const p = z.object({ id: z.string(), name: z.string() }).parse(req.params);
    await ensureProject(p.id);
    await secrets.remove(p.id, p.name);
    return { ok: true };
  });
}

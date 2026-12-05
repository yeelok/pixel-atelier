import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { z } from 'zod';

const bool = z
  .enum(['1', '0', 'true', 'false', 'yes', 'no'])
  .transform((v) => v === '1' || v === 'true' || v === 'yes');

/**
 * Orchestrator configuration from environment variables. Secrets are read from files
 * (`*_FILE`) kept on the factory VM, never from the environment or the database
 * (NFR-013, NFR-014).
 */
const Env = z.object({
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().default(4000),
  /** Postgres URL. Without it: PGlite in DATA_DIR and an in-memory queue (development only). */
  DATABASE_URL: z.string().optional(),
  DATA_DIR: z.string().default('./data'),
  /** Where run workspaces live, as this process sees them. */
  WORKSPACES_DIR: z.string().optional(),
  /** The same directory as the Docker host sees it (when the orchestrator runs in a container). */
  WORKSPACES_HOST_DIR: z.string().optional(),
  APPS_DIR: z.string().optional(),
  APPS_HOST_DIR: z.string().optional(),

  RUNTIME: z.enum(['cli-subscription', 'api-key', 'fake']).default('fake'),
  CLAUDE_OAUTH_TOKEN_FILE: z.string().optional(),
  ANTHROPIC_API_KEY_FILE: z.string().optional(),
  CLAUDE_MODEL: z.string().optional(),
  /** Minutes before an agent invocation is killed (the watchdog usually acts first). */
  AGENT_TIMEOUT_MIN: z.coerce.number().int().positive().default(120),
  FAKE_AGENT_DELAY_MS: z.coerce.number().int().nonnegative().default(400),

  /**
   * Where agents run (ADR-0009). docker: each in a runner container. host: on this machine in
   * Claude's auto mode (the factory VM). local: on this machine, limited to an allow-list of
   * commands (development on a laptop, ADR-0008).
   */
  SANDBOX: z.enum(['docker', 'host', 'local']).default('docker'),
  /**
   * How previews and deployed apps run outside `SANDBOX=docker`: as processes from the manifest's
   * start command, or built from the app's own Dockerfile (or compose.yaml, ADR-0010). Default:
   * dockerfile on host, processes on local.
   */
  APPS: z.enum(['processes', 'dockerfile']).optional(),
  RUNNER_IMAGE: z.string().default('pixel-atelier-runner:latest'),
  RUNNER_USER: z.string().default('1000:1000'),
  RUNNER_MEMORY_MB: z.coerce.number().int().positive().default(4096),
  RUNNER_CPUS: z.coerce.number().positive().default(2),
  AGENT_NETWORK: z.string().default('pixel-atelier-agents'),
  APPS_NETWORK: z.string().default('pixel-atelier-apps'),
  /** Extra host variables passed to local agents (e.g. ANTHROPIC_BASE_URL). */
  LOCAL_INHERIT_ENV: z.string().default(''),

  /** Agents working at once (NFR-009). */
  CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
  /** Host or IP in preview/app URLs (NFR-012). */
  PUBLIC_HOST: z.string().default('localhost'),
  PORT_RANGE: z
    .string()
    .regex(/^\d+-\d+$/)
    .default('41000-41999'),
  PREVIEW_HEALTH_TIMEOUT_SEC: z.coerce.number().int().positive().default(300),
  DEPLOY_HEALTH_TIMEOUT_SEC: z.coerce.number().int().positive().default(900),

  GIT_SSH_KEY_FILE: z.string().optional(),
  GITHUB_TOKEN_FILE: z.string().optional(),
  /** Account or org new repos are created under. */
  GITHUB_OWNER: z.string().optional(),
  GITHUB_OWNER_IS_ORG: bool.default(false),
  GIT_AUTHOR_NAME: z.string().default('PixelAtelier'),
  GIT_AUTHOR_EMAIL: z.string().default('factory@pixel-atelier.local'),

  /** 32-byte key (hex or base64) for per-project secrets. */
  SECRETS_KEY_FILE: z.string().optional(),

  WATCHDOG_SAME_FAILURES: z.coerce.number().int().min(2).default(5),
  WATCHDOG_NO_PROGRESS_MIN: z.coerce.number().int().min(1).default(30),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const e = Env.parse(env);
  const dataDir = resolve(e.DATA_DIR);
  const workspacesDir = resolve(e.WORKSPACES_DIR ?? `${dataDir}/workspaces`);
  const appsDir = resolve(e.APPS_DIR ?? `${dataDir}/apps`);
  const [from, to] = e.PORT_RANGE.split('-').map(Number) as [number, number];
  return {
    host: e.HOST,
    port: e.PORT,
    databaseUrl: e.DATABASE_URL ?? null,
    dataDir,
    workspacesDir,
    workspacesHostDir: e.WORKSPACES_HOST_DIR ?? workspacesDir,
    appsDir,
    appsHostDir: e.APPS_HOST_DIR ?? appsDir,
    runtime: e.RUNTIME,
    oauthTokenFile: e.CLAUDE_OAUTH_TOKEN_FILE ?? null,
    apiKeyFile: e.ANTHROPIC_API_KEY_FILE ?? null,
    model: e.CLAUDE_MODEL ?? null,
    agentTimeoutMs: e.AGENT_TIMEOUT_MIN * 60_000,
    fakeAgentDelayMs: e.FAKE_AGENT_DELAY_MS,
    sandbox: e.SANDBOX,
    apps: e.APPS ?? (e.SANDBOX === 'local' ? 'processes' : 'dockerfile'),
    runnerImage: e.RUNNER_IMAGE,
    runnerUser: e.RUNNER_USER,
    runnerMemoryBytes: e.RUNNER_MEMORY_MB * 1024 * 1024,
    runnerNanoCpus: Math.round(e.RUNNER_CPUS * 1e9),
    agentNetwork: e.AGENT_NETWORK,
    appsNetwork: e.APPS_NETWORK,
    localInheritEnv: e.LOCAL_INHERIT_ENV.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    concurrency: e.CONCURRENCY,
    publicHost: e.PUBLIC_HOST,
    portRange: { from, to },
    previewHealthTimeoutMs: e.PREVIEW_HEALTH_TIMEOUT_SEC * 1000,
    deployHealthTimeoutMs: e.DEPLOY_HEALTH_TIMEOUT_SEC * 1000,
    sshKeyFile: optionalFile(e.GIT_SSH_KEY_FILE),
    githubTokenFile: optionalFile(e.GITHUB_TOKEN_FILE),
    githubOwner: e.GITHUB_OWNER ?? null,
    githubOwnerIsOrg: e.GITHUB_OWNER_IS_ORG,
    gitAuthorName: e.GIT_AUTHOR_NAME,
    gitAuthorEmail: e.GIT_AUTHOR_EMAIL,
    secretsKeyFile: optionalFile(e.SECRETS_KEY_FILE),
    watchdogSameFailures: e.WATCHDOG_SAME_FAILURES,
    watchdogNoProgressMs: e.WATCHDOG_NO_PROGRESS_MIN * 60_000,
    logLevel: e.LOG_LEVEL,
  };
}

/**
 * Optional integrations (SSH key, GitHub token, secrets key) are off when their file is absent,
 * so one compose file serves every setup.
 */
function optionalFile(path: string | undefined): string | null {
  return path && existsSync(path) ? path : null;
}

/** Read a secret file (trimmed). Never logged. */
export function readSecretFile(path: string): string {
  const v = readFileSync(path, 'utf8').trim();
  if (!v) throw new Error(`secret file is empty: ${path}`);
  return v;
}

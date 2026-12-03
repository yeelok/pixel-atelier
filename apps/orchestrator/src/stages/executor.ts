import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import type { ArtifactKind, Gate, Stage, WorkStage } from '@pixel-atelier/events';
import type { GitProvider } from '@pixel-atelier/git';
import {
  ACCEPTANCE_PATH,
  AppManifest,
  MANIFEST_PATH,
  REVIEW_PATH,
  acceptancePrompt,
  buildPrompt,
  designPath,
  designPrompt,
  parseAcceptanceCriteria,
  reviewPrompt,
  specPath,
  specPrompt,
  tasksPath,
  type Feedback,
  type RunContext,
} from '@pixel-atelier/roles';
import type { AgentResult, Launcher } from '@pixel-atelier/runtime';
import { z } from 'zod';

import type { AgentRoster } from '../agents/roster.js';
import type { ProjectRow, RunRow, Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import type { StageContext, StageExecutor, StageOutcome } from '../pipeline/engine.js';
import type { RunMachineContext } from '../pipeline/machine.js';
import type { DeployService } from '../services/deploy.js';
import type { PreviewService } from '../services/preview.js';
import type { SecretsService } from '../services/secrets.js';
import type { Watchdog } from '../watchdog/watchdog.js';
import type { GitService } from '../workspace/git.js';
import { readWorkspaceFile } from '../workspace/safe-fs.js';
import type { AgentInvoker } from './agents.js';
import { runShell, verify, type VerifyResult } from './verify.js';

export const ReviewReport = z.object({
  verdict: z.enum(['approve', 'changes_requested']),
  summary: z.string().default(''),
  findings: z
    .array(
      z.object({
        file: z.string(),
        line: z.coerce.number().int().nonnegative().default(0),
        severity: z.enum(['blocker', 'major', 'minor', 'nit']).catch('minor'),
        comment: z.string(),
      }),
    )
    .default([]),
});
export type ReviewReport = z.infer<typeof ReviewReport>;

export const AcceptanceReport = z.object({
  criteria: z.array(
    z.object({ id: z.string(), met: z.boolean(), evidence: z.string().default('') }),
  ),
});

export type ExecutorDeps = {
  store: Store;
  bus: EventBus;
  roster: AgentRoster;
  watchdog: Watchdog;
  agents: AgentInvoker;
  /** Runs untrusted commands (tests, builds, git commits) in the sandbox. */
  sandbox: Launcher;
  git: GitService;
  provider: GitProvider | null;
  preview: PreviewService;
  deployer: DeployService;
  secrets: SecretsService;
  workspacesDir: string;
  log: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
};

/** Raised inside a stage to end the attempt with an outcome. */
class Outcome extends Error {
  constructor(readonly outcome: StageOutcome) {
    super(outcome.type);
  }
}

const retry = (reason: string) => new Outcome({ type: 'retry', reason });

/**
 * Does the real work of each pipeline stage: prepares the workspace, runs the role's agent,
 * commits and collects its work, checks it, and records artifacts for the gate views.
 */
export class FactoryExecutor implements StageExecutor {
  constructor(private readonly deps: ExecutorDeps) {}

  async execute(ctx: StageContext): Promise<StageOutcome> {
    try {
      switch (ctx.stage) {
        case 'spec':
          return await this.spec(ctx);
        case 'design':
          return await this.design(ctx);
        case 'build':
          return await this.build(ctx);
        case 'review':
          return await this.review(ctx);
        case 'deploy':
          return await this.deploy(ctx);
      }
    } catch (err) {
      if (err instanceof Outcome) return err.outcome;
      throw err;
    }
  }

  // ---------- stages ----------

  private async spec(ctx: StageContext): Promise<StageOutcome> {
    const { run, project } = ctx;
    const ws = await this.workspace(run, project);
    const feedback = await this.gateFeedback(run, 'spec');
    await this.agent(ctx, 'pm', 'Writing the spec', specPrompt(this.runContext(run, feedback)), ws);
    const head = await this.commit(ctx, ws, `docs: spec for ${run.title}`);
    const spec = await this.deps.git.show(project.id, head, specPath(run.id));
    if (!spec?.trim()) throw retry(`The PM did not write ${specPath(run.id)}`);
    if (parseAcceptanceCriteria(spec).length === 0) {
      throw retry(`The spec has no acceptance criteria (expected "- [ ] AC-1: ..." lines)`);
    }
    await this.artifact(run, 'spec', 'Spec', 'spec', spec);
    await this.pushBranch(run, project);
    return { type: 'done' };
  }

  private async design(ctx: StageContext): Promise<StageOutcome> {
    const { run } = ctx;
    let project = ctx.project;
    project = await this.ensureRemoteRepo(run, project);
    const ws = await this.workspace(run, project);
    const feedback = await this.gateFeedback(run, 'design');
    await this.agent(
      ctx,
      'architect',
      'Designing the system',
      designPrompt(this.runContext(run, feedback)),
      ws,
    );
    const head = await this.commit(ctx, ws, `docs: design and plan for ${run.title}`);
    const git = this.deps.git;
    const design = await git.show(project.id, head, designPath(run.id));
    const tasks = await git.show(project.id, head, tasksPath(run.id));
    if (!design?.trim()) throw retry(`The Architect did not write ${designPath(run.id)}`);
    if (!tasks?.trim()) throw retry(`The Architect did not write ${tasksPath(run.id)}`);
    await this.manifest(project, head);

    await this.artifact(run, 'design', 'Design', 'design', design);
    for (const file of await git.changedFiles(project.id, this.base(run), head, 'docs/adr')) {
      const adr = await git.show(project.id, head, file);
      if (adr) await this.artifact(run, 'design', file.split('/').pop() ?? file, 'design', adr);
    }
    await this.artifact(run, 'plan', 'Task plan', 'design', tasks);
    await this.pushBranch(run, project);
    return { type: 'done' };
  }

  private async build(ctx: StageContext): Promise<StageOutcome> {
    const { run, project, signal } = ctx;
    const ws = await this.workspace(run, project);
    const feedback = await this.buildFeedback(run);
    await this.agent(
      ctx,
      'engineer',
      'Implementing the plan',
      buildPrompt(this.runContext(run, feedback)),
      ws,
    );
    const head = await this.commit(ctx, ws, `feat: ${run.title}`);
    const manifest = await this.manifest(project, head);
    await this.pushBranch(run, project);

    const result = await this.check(ctx, ws, manifest, 'build');
    if (signal.aborted) throw retry('aborted');
    if (!result.ok) {
      await this.deps.store.setKv(`verify:${run.id}`, { output: result.output.slice(-12_000) });
      throw retry(
        `Checks failed at \`${result.failedStep ?? 'unknown'}\`:\n${result.output.slice(-4000)}`,
      );
    }
    await this.deps.store.setKv(`verify:${run.id}`, null);
    return { type: 'done' };
  }

  private async review(ctx: StageContext): Promise<StageOutcome> {
    const { run, project, signal } = ctx;
    const ws = await this.workspace(run, project);
    const head = await this.commit(ctx, ws, `chore: tidy before review`);
    const manifest = await this.manifest(project, head);

    // CI first: no point reviewing a red build.
    const ci = await this.check(ctx, ws, manifest, 'review');
    await this.deps.bus.emit('ci.result', { status: ci.ok ? 'passed' : 'failed' }, this.ctx(run));
    if (signal.aborted) throw retry('aborted');
    if (!ci.ok) {
      await this.deps.store.setKv(`verify:${run.id}`, { output: ci.output.slice(-12_000) });
      return { type: 'rework', reason: `CI failed at \`${ci.failedStep ?? 'unknown'}\`` };
    }

    const diff = await this.deps.git.diff(project.id, this.base(run), head);
    await this.artifact(run, 'diff', 'Code changes', 'review', diff);

    await this.agent(
      ctx,
      'reviewer',
      'Reviewing the change',
      reviewPrompt({ ...this.runContext(run, []), baseRef: this.base(run) }),
      ws,
    );
    const raw = await readWorkspaceFile(ws, REVIEW_PATH);
    const parsed = raw ? ReviewReport.safeParse(safeJson(raw)) : null;
    if (!parsed?.success) throw retry(`The Reviewer did not write a valid ${REVIEW_PATH}`);
    const report = parsed.data;
    await this.artifact(run, 'review', 'Code review', 'review', JSON.stringify(report, null, 2));

    const blocking = report.findings.filter(
      (f) => f.severity === 'blocker' || f.severity === 'major',
    );
    if (report.verdict === 'changes_requested' && blocking.length > 0) {
      return { type: 'rework', reason: formatFindings(report, blocking) };
    }

    const preview = await this.deps.preview.start({
      run,
      workspaceDir: ws,
      manifest,
      env: await this.deps.secrets.env(project.id),
      signal,
    });
    if (!preview.ok) {
      // The signal may have fired while the preview was starting.
      if (isAborted(signal)) throw retry('aborted');
      return { type: 'rework', reason: preview.reason.slice(0, 6000) };
    }
    return { type: 'done' };
  }

  private async deploy(ctx: StageContext): Promise<StageOutcome> {
    const { run, signal } = ctx;
    const project = (await this.deps.store.getProject(ctx.project.id)) ?? ctx.project;
    const ws = await this.workspace(run, project);
    const devops = await this.deps.roster.assign('devops', run.id, 'Shipping the release');
    let deployed;
    try {
      const head = await this.commit(ctx, ws, `chore: release ${run.title}`);
      const manifest = await this.manifest(project, head);
      const ref = await this.merge(run, project);
      deployed = await this.deps.deployer.deploy({
        run,
        project,
        ref,
        manifest,
        env: await this.deps.secrets.env(project.id),
        signal,
      });
    } finally {
      await this.deps.roster.release(devops);
    }
    if (signal.aborted) throw retry('aborted');
    if (!deployed.ok) return { type: 'rework', reason: deployed.reason.slice(0, 6000) };

    // FR-020: done only when every acceptance criterion is verified against the running app.
    const spec = (await this.deps.store.latestArtifact(run.id, 'spec'))?.content ?? '';
    const criteria = parseAcceptanceCriteria(spec);
    await this.agent(
      ctx,
      'qa',
      'Checking acceptance criteria',
      acceptancePrompt({ ...this.runContext(run, []), appUrl: deployed.internalUrl, criteria }),
      ws,
      { network: 'apps' },
    );
    const raw = await readWorkspaceFile(ws, ACCEPTANCE_PATH);
    const parsed = raw ? AcceptanceReport.safeParse(safeJson(raw)) : null;
    if (!parsed?.success) throw retry(`QA did not write a valid ${ACCEPTANCE_PATH}`);
    const results = criteria.map((c) => {
      const r = parsed.data.criteria.find((x) => x.id === c.id);
      return {
        id: c.id,
        text: c.text,
        met: r?.met ?? false,
        evidence: r?.evidence ?? 'Not checked',
      };
    });
    await this.artifact(
      run,
      'acceptance',
      'Acceptance check',
      'deploy',
      JSON.stringify({ url: deployed.url, criteria: results }, null, 2),
    );
    const unmet = results.filter((r) => !r.met);
    if (unmet.length > 0) {
      return {
        type: 'rework',
        reason: `Acceptance criteria not met on the deployed app:\n${unmet
          .map((u) => `- ${u.id}: ${u.text} — ${u.evidence}`)
          .join('\n')}`,
      };
    }
    return { type: 'done' };
  }

  // ---------- helpers ----------

  private ctx(run: RunRow) {
    return { runId: run.id, projectId: run.projectId };
  }

  private base(run: RunRow): string {
    if (!run.baseCommit) throw new Error('run has no base commit');
    return run.baseCommit;
  }

  private runContext(run: RunRow, feedback: Feedback[]): RunContext {
    return { runId: run.id, kind: run.kind, title: run.title, input: run.input, feedback };
  }

  /** Create the run's workspace on first use; later attempts reuse it. */
  private async workspace(run: RunRow, project: ProjectRow): Promise<string> {
    const dir = join(this.deps.workspacesDir, run.id);
    if (await exists(join(dir, '.git'))) return dir;
    const { git, store } = this.deps;
    if (run.kind === 'feature' && !project.repoUrl) {
      // A project kept only in the factory (built before GitHub was set up): work on its copy.
      if (!(await git.hasMirror(project.id))) {
        throw new Outcome({
          type: 'pause',
          reason:
            'This project has no code yet: start a new app run on it, or give it a repository',
        });
      }
    } else if (project.repoUrl) {
      if (!git.canUseRemote) {
        throw new Outcome({
          type: 'pause',
          reason: 'No SSH key configured for the git service (GIT_SSH_KEY_FILE)',
        });
      }
      try {
        await git.ensureMirror(project.id, {
          remoteUrl: project.repoUrl,
          defaultBranch: project.defaultBranch,
        });
        await git.fetchRemote(project.id);
      } catch (err) {
        throw new Outcome({
          type: 'pause',
          reason: `Could not fetch ${project.repoUrl}: ${errMsg(err)}`,
        });
      }
    } else {
      await git.ensureMirror(project.id, { newRepoName: project.name });
    }
    const branch = run.branch ?? branchName(run);
    await mkdir(this.deps.workspacesDir, { recursive: true });
    const base = await git.createWorkspace(project.id, dir, branch, project.defaultBranch);
    await store.updateRun(run.id, { branch, baseCommit: base });
    run.branch = branch;
    run.baseCommit = base;
    return dir;
  }

  /**
   * Projects without a repository get one on GitHub at Design (architecture §4): new apps, and
   * apps kept only in the factory from before GitHub was set up (their history is pushed).
   */
  private async ensureRemoteRepo(run: RunRow, project: ProjectRow): Promise<ProjectRow> {
    const { provider, git, store } = this.deps;
    if (project.repoUrl || !provider || !git.canUseRemote) return project;
    try {
      const repo = await provider.createRepo({ name: project.slug, description: run.title });
      await store.updateProject(project.id, {
        repoUrl: repo.sshUrl,
        defaultBranch: repo.defaultBranch,
      });
      await git.ensureMirror(project.id, { newRepoName: project.name });
      await git.setRemote(project.id, repo.sshUrl);
      await git.push(project.id, [project.defaultBranch]);
      this.deps.log('info', 'created repository', { runId: run.id, repo: repo.htmlUrl });
      return { ...project, repoUrl: repo.sshUrl, defaultBranch: repo.defaultBranch };
    } catch (err) {
      throw retry(`Could not create the GitHub repository: ${errMsg(err)}`);
    }
  }

  private async agent(
    ctx: StageContext,
    role: Parameters<AgentInvoker['invoke']>[0]['role'],
    task: string,
    prompt: string,
    workspaceDir: string,
    extra: { network?: 'agent' | 'apps' } = {},
  ): Promise<AgentResult> {
    const result = await this.deps.agents.invoke({
      run: ctx.run,
      role,
      task,
      prompt,
      workspaceDir,
      signal: ctx.signal,
      env: await this.deps.secrets.env(ctx.project.id),
      ...extra,
    });
    if (result.ok) return result;
    const error = result.error;
    if (!error) throw retry('Agent failed without an error');
    switch (error.kind) {
      case 'usage_limit':
        throw new Outcome({ type: 'usage_limit', resetsAt: error.resetsAt });
      case 'auth':
        throw new Outcome({
          type: 'pause',
          reason: `Claude authentication failed: ${error.message}. Check the OAuth token on the VM.`,
        });
      case 'aborted':
        throw retry('aborted');
      default:
        throw retry(`${roleTitle(role)} agent failed (${error.kind}): ${error.message}`);
    }
  }

  /** Commit leftover changes in the sandbox and copy the branch into the trusted mirror. */
  private async commit(ctx: StageContext, ws: string, message: string): Promise<string> {
    const { run, project, signal } = ctx;
    const branch = run.branch ?? branchName(run);
    const r = await runShell(this.deps.sandbox, {
      workspaceDir: ws,
      command: [
        `[ "$(git symbolic-ref --short HEAD)" = "$BRANCH" ] || { echo "workspace is not on $BRANCH" >&2; exit 3; }`,
        'git add -A',
        'git diff --cached --quiet || git commit -q -m "$MSG"',
      ].join(' && '),
      env: { BRANCH: branch, MSG: message },
      network: 'none',
      timeoutMs: 5 * 60_000,
      signal,
      labels: { 'pixel-atelier.run': run.id },
    });
    if (r.aborted) throw retry('aborted');
    if (r.exitCode !== 0) throw retry(`Committing the work failed: ${r.output.slice(-2000)}`);
    const head = await this.deps.git.collect(project.id, ws, branch);
    const key = `head:${run.id}`;
    if ((await this.deps.store.getKv<string>(key)) !== head) {
      await this.deps.store.setKv(key, head);
      await this.deps.watchdog.progress(run.id);
    }
    return head;
  }

  private async manifest(project: ProjectRow, head: string): Promise<AppManifest> {
    const raw = await this.deps.git.show(project.id, head, MANIFEST_PATH);
    if (!raw) throw retry(`${MANIFEST_PATH} is missing`);
    const parsed = AppManifest.safeParse(safeJson(raw));
    if (!parsed.success) throw retry(`${MANIFEST_PATH} is invalid: ${parsed.error.message}`);
    return parsed.data;
  }

  /** Run install/test/build and record test results (FR-006, FR-015). */
  private async check(
    ctx: StageContext,
    ws: string,
    manifest: AppManifest,
    stage: Stage,
  ): Promise<VerifyResult> {
    const { run } = ctx;
    const qa = await this.deps.roster.assign('qa', run.id, 'Running the test suite');
    let result: VerifyResult;
    try {
      result = await verify(this.deps.sandbox, {
        workspaceDir: ws,
        manifest,
        env: await this.deps.secrets.env(ctx.project.id),
        signal: ctx.signal,
        labels: { 'pixel-atelier.run': run.id },
      });
    } finally {
      await this.deps.roster.release(qa);
    }
    if (result.aborted) return result;
    const tests = result.tests ?? {
      passed: result.ok ? 1 : 0,
      failed: result.ok ? 0 : 1,
      skipped: 0,
      durationMs: 0,
      coveragePercent: null,
    };
    await this.deps.bus.emit(
      'tests.result',
      {
        passed: tests.passed,
        failed: tests.failed,
        skipped: tests.skipped,
        durationMs: tests.durationMs,
      },
      this.ctx(run),
    );
    const key = `tests:${run.id}`;
    const fingerprint = `${String(tests.passed)}/${String(tests.failed)}/${result.failedStep ?? 'ok'}`;
    if ((await this.deps.store.getKv<string>(key)) !== fingerprint) {
      await this.deps.store.setKv(key, fingerprint);
      await this.deps.watchdog.progress(run.id);
    }
    await this.artifact(
      run,
      'tests',
      result.ok ? 'Tests passed' : 'Tests failed',
      stage,
      JSON.stringify(tests),
    );
    if (!result.ok)
      await this.artifact(
        run,
        'log',
        `Checks failed (${result.failedStep ?? '?'})`,
        stage,
        result.output,
      );
    return result;
  }

  private async pushBranch(run: RunRow, project: ProjectRow): Promise<void> {
    const fresh = (await this.deps.store.getProject(project.id)) ?? project;
    if (!fresh.repoUrl || !this.deps.git.canUseRemote || !run.branch) return;
    try {
      await this.deps.git.push(project.id, [run.branch], { force: true });
    } catch (err) {
      throw retry(`Pushing ${run.branch} failed: ${errMsg(err)}`);
    }
  }

  /** Merge the run branch into the default branch; returns the ref to deploy. */
  private async merge(run: RunRow, project: ProjectRow): Promise<string> {
    const { git, provider, store } = this.deps;
    const branch = run.branch ?? branchName(run);
    const target = project.defaultBranch;
    if (project.repoUrl && provider?.handles(project.repoUrl) && git.canUseRemote) {
      const mergedKey = `merged:${run.id}`;
      try {
        await git.fetchRemote(project.id, [target]);
        // A rework after this run's pull request was merged (e.g. the deploy failed).
        const mergedAt = await store.getKv<string>(mergedKey);
        if (mergedAt) {
          const carried = await git.carryOver(project.id, branch, target, mergedAt);
          if (carried === 'same') return target;
        }
        await git.push(project.id, [branch], { force: true });
        const spec = (await store.latestArtifact(run.id, 'spec'))?.content ?? '';
        const pr = await provider.openPullRequest({
          repoUrl: project.repoUrl,
          head: branch,
          base: target,
          title: run.title,
          body: `Built by PixelAtelier (run ${run.id}).\n\n${spec.slice(0, 50_000)}`,
        });
        await store.updateRun(run.id, { prNumber: pr.number, prUrl: pr.url });
        await provider.mergePullRequest({
          repoUrl: project.repoUrl,
          number: pr.number,
          title: run.title,
        });
        await git.fetchRemote(project.id, [target]);
        await store.setKv(mergedKey, await git.tip(project.id, target));
      } catch (err) {
        throw new Outcome({
          type: 'pause',
          reason: `Could not merge the pull request: ${errMsg(err)}`,
        });
      }
      return target;
    }
    if (!(await git.fastForward(project.id, target, branch))) {
      throw new Outcome({
        type: 'pause',
        reason: `${target} has moved on since this run started; merge ${branch} by hand, then resume`,
      });
    }
    if (project.repoUrl && git.canUseRemote) {
      await git.push(project.id, [target]).catch((err: unknown) => {
        this.deps.log('warn', 'push of default branch failed', { err: errMsg(err) });
      });
    }
    return target;
  }

  private async artifact(
    run: RunRow,
    kind: ArtifactKind,
    title: string,
    stage: Stage,
    content: string,
  ): Promise<void> {
    const a = await this.deps.store.addArtifact({ runId: run.id, kind, title, stage, content });
    await this.deps.bus.emit('artifact.created', { artifactId: a.id, kind, title }, this.ctx(run));
  }

  // ---------- feedback ----------

  /** Owner comments from the last rejection of this gate, if it was rejected. */
  private async gateFeedback(run: RunRow, gate: Gate): Promise<Feedback[]> {
    const gates = (await this.deps.store.listGates(run.id)).filter((g) => g.gate === gate);
    const last = gates.at(-1);
    if (last?.status !== 'rejected') return [];
    return [
      { source: `the owner at the ${gate} gate`, text: await this.formatRejection(run, last) },
    ];
  }

  private async formatRejection(
    run: RunRow,
    g: { comment: string | null; comments: { artifactId: string; line: number; text: string }[] },
  ): Promise<string> {
    const byId = new Map((await this.deps.store.listArtifacts(run.id)).map((a) => [a.id, a]));
    const lines = g.comments.map((c) => {
      const a = byId.get(c.artifactId);
      const where = a ? describeLine(a.kind, a.title, a.content, c.line) : `line ${String(c.line)}`;
      return `- ${where}: ${c.text}`;
    });
    return [g.comment ?? '', ...lines].filter(Boolean).join('\n') || 'Rejected without comments.';
  }

  private async buildFeedback(run: RunRow): Promise<Feedback[]> {
    const out: Feedback[] = [];
    const lastRework = (run.snapshot as { context?: RunMachineContext } | null)?.context
      ?.lastRework;
    if (lastRework === 'release gate rejected') {
      const g = await this.deps.store.lastRejection(run.id, 'release');
      if (g)
        out.push({
          source: 'the owner at the release gate',
          text: await this.formatRejection(run, g),
        });
    } else if (lastRework) {
      out.push({ source: 'review / deploy', text: lastRework });
    }
    const verifyFail = await this.deps.store.getKv<{ output: string }>(`verify:${run.id}`);
    if (verifyFail)
      out.push({
        source: 'the automated checks (install, test, build)',
        text: '```\n' + verifyFail.output + '\n```',
      });
    return out;
  }
}

export function branchName(run: { id: string; title: string }): string {
  const slug = run.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
  return `pixel-atelier/${slug || 'run'}-${run.id.slice(-6).toLowerCase()}`;
}

function formatFindings(report: ReviewReport, blocking: ReviewReport['findings']): string {
  const items = blocking.map(
    (f) => `- [${f.severity}] ${f.file}${f.line ? `:${String(f.line)}` : ''}: ${f.comment}`,
  );
  return `Code review requested changes. ${report.summary}\n${items.join('\n')}`.slice(0, 8000);
}

function roleTitle(role: string): string {
  return role === 'pm' ? 'PM' : role.charAt(0).toUpperCase() + role.slice(1);
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

export type { WorkStage };

/** Read the flag through a call so TypeScript does not keep an earlier narrowing across awaits. */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/**
 * Where an owner's inline comment points, in terms an agent can act on: the file and line for a
 * diff, or the quoted line for a document.
 */
export function describeLine(kind: string, title: string, content: string, line: number): string {
  const lines = content.split('\n');
  const text = (lines[line - 1] ?? '').trim().slice(0, 200);
  if (kind !== 'diff') return `${title}, line ${String(line)} ("${text}")`;
  let file = '';
  let newLine = 0;
  for (let i = 0; i < Math.min(line, lines.length); i++) {
    const l = lines[i] ?? '';
    if (l.startsWith('+++ ')) file = l.replace(/^\+\+\+ (b\/)?/, '');
    else if (l.startsWith('@@')) newLine = Number(/\+(\d+)/.exec(l)?.[1] ?? '1') - 1;
    else if (!l.startsWith('-') && !l.startsWith('\\')) newLine++;
  }
  return `${file || 'diff'}:${String(newLine)} ("${text}")`;
}

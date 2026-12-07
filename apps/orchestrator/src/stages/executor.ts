import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type {
  AgentRole,
  ArtifactKind,
  EvidenceReport,
  Gate,
  ModelStage,
  Stage,
  WorkStage,
} from '@pixel-atelier/events';
import type { GitProvider } from '@pixel-atelier/git';
import {
  AppManifest,
  GATE_CHECK_PATH,
  MANIFEST_PATH,
  QA_PLAN_PATH,
  QUESTIONS_DIR,
  QUESTIONS_PATH,
  REVIEW_PATH,
  buildPrompt,
  designPath,
  designPrompt,
  parseAcceptanceCriteria,
  qaPlanPrompt,
  reviewPrompt,
  specPath,
  specPrompt,
  tasksPath,
  type Feedback,
  type RunContext,
} from '@pixel-atelier/roles';
import {
  GateCheck,
  QuestionsFile,
  type Question,
  type QuestionRound,
  type QuestionVisual,
} from '@pixel-atelier/events';
import { AuthPolicyError, type AgentResult, type Launcher } from '@pixel-atelier/runtime';
import { z } from 'zod';

import type { AgentRoster } from '../agents/roster.js';
import type { ProjectRow, RunRow, Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import {
  gateCheckKey,
  type StageContext,
  type StageExecutor,
  type StageOutcome,
} from '../pipeline/engine.js';
import type { RunMachineContext } from '../pipeline/machine.js';
import type { DeployService } from '../services/deploy.js';
import type { PreviewService } from '../services/preview.js';
import type { SecretsService } from '../services/secrets.js';
import type { SettingsService } from '../services/settings.js';
import type { Watchdog } from '../watchdog/watchdog.js';
import type { GitService } from '../workspace/git.js';
import { loadRounds, saveRounds } from '../pipeline/questions.js';
import { readWorkspaceBytes, readWorkspaceFile } from '../workspace/safe-fs.js';
import type { AgentInvoker } from './agents.js';
import { agentCommands } from './agent-commands.js';
import { findComments, type FoundComment } from './comments.js';
import { mergeWithConflictRecovery } from './merge.js';
import { creditTests, EvidenceUnavailableError, QaPlan, type EvidenceRunner } from './evidence.js';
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
  risk: z.enum(['low', 'medium', 'high']).catch('medium').default('medium'),
  /** The Reviewer thinks a human should decide before release. */
  askOwner: z.boolean().catch(true).default(true),
  ownerReasons: z.array(z.string()).catch([]).default([]),
});
export type ReviewReport = z.infer<typeof ReviewReport>;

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
  settings: SettingsService;
  /** Runs QA plans in a browser and keeps the screenshots. */
  evidence: EvidenceRunner;
  /** Where the PM's pictures for its questions are kept, one folder per run (FR-033). */
  questionsDir?: string;
  /** Previews and deployed apps are built from the app's own Dockerfile (ADR-0009). */
  appsFromDockerfile?: boolean;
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

/** Pause reason when the `claude` CLI isn't logged in or its session expired. */
export const CLAUDE_LOGIN_PAUSE =
  'Claude is not logged in on the factory: run `claude` and log in (or, with a token file, put a ' +
  'new `claude setup-token` token in it), then Resume';

/** Which settings entry picks each role's model. */
const MODEL_STAGE: Partial<Record<AgentRole, ModelStage>> = {
  pm: 'spec',
  architect: 'design',
  engineer: 'build',
  reviewer: 'review',
  qa: 'qa',
};

/** Past these sizes the owner is asked, whatever the agents say. */
const MAX_CRITERIA = 12;
const MAX_TASKS = 20;
const MAX_CHANGED_LINES = 1500;
/** Rounds of questions the PM may ask before it must write the spec (FR-033). */
const MAX_QUESTION_ROUNDS = 3;
const MAX_VISUAL_BYTES = 1_000_000;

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
    const rounds = await loadRounds(this.deps.store, run.id);
    // A new app always starts with questions; after that the PM asks only when it must.
    const ask =
      rounds.length >= MAX_QUESTION_ROUNDS
        ? 'no'
        : rounds.length === 0 && run.kind === 'greenfield'
          ? 'must'
          : 'may';
    await this.clear(ws, GATE_CHECK_PATH);
    await this.clear(ws, QUESTIONS_PATH);
    await rm(join(ws, QUESTIONS_DIR), { recursive: true, force: true });
    await this.agent(
      ctx,
      'pm',
      rounds.length === 0 ? 'Writing the spec' : 'Writing the spec from your answers',
      specPrompt({ ...(await this.runContext(run, feedback)), questions: { rounds, ask } }),
      ws,
    );
    if (ask !== 'no') {
      const raw = await readWorkspaceFile(ws, QUESTIONS_PATH);
      if (raw !== null) return this.askOwner(run, ws, raw, rounds);
    }
    const head = await this.commit(ctx, ws, `docs: spec for ${run.title}`);
    const spec = await this.deps.git.show(project.id, head, specPath(run.id));
    if (!spec?.trim()) throw retry(`The PM did not write ${specPath(run.id)}`);
    const criteria = parseAcceptanceCriteria(spec);
    if (criteria.length === 0) {
      throw retry(`The spec has no acceptance criteria (expected "- [ ] AC-1: ..." lines)`);
    }
    await this.artifact(run, 'spec', 'Spec', 'spec', spec);
    await this.pushBranch(run, project);
    await this.saveGateCheck(run, 'spec', await this.agentCheck(ws, 'The PM'), [
      criteria.length > MAX_CRITERIA && `Big scope: ${String(criteria.length)} acceptance criteria`,
    ]);
    return { type: 'done' };
  }

  /** Keep the PM's questions and pictures for the owner; the run waits for the answers. */
  private async askOwner(
    run: RunRow,
    ws: string,
    raw: string,
    rounds: QuestionRound[],
  ): Promise<StageOutcome> {
    const parsed = QuestionsFile.safeParse(safeJson(raw));
    if (!parsed.success) {
      throw retry(`${QUESTIONS_PATH} is not valid:\n${z.prettifyError(parsed.error)}`);
    }
    const round = rounds.length + 1;
    const questions: Question[] = [];
    for (const q of parsed.data.questions) {
      const visual = q.visual && (await this.keepVisual(run, ws, round, q.visual));
      const kept: Question = { ...q };
      if (visual) kept.visual = visual;
      else delete kept.visual;
      questions.push(kept);
    }
    rounds.push({
      round,
      intro: parsed.data.intro,
      questions,
      askedAt: new Date().toISOString(),
      answers: null,
      notes: '',
      answeredAt: null,
    });
    await saveRounds(this.deps.store, run.id, rounds);
    await this.deps.bus.emit('questions.asked', { round, count: questions.length }, this.ctx(run));
    await this.deps.watchdog.progress(run.id);
    return { type: 'ask' };
  }

  /** Copy one picture out of the workspace; a missing or oversized one is left out. */
  private async keepVisual(
    run: RunRow,
    ws: string,
    round: number,
    visual: QuestionVisual,
  ): Promise<QuestionVisual | null> {
    const dir = this.deps.questionsDir;
    if (!dir) return null;
    const bytes = await readWorkspaceBytes(ws, `${QUESTIONS_DIR}/${visual.file}`, MAX_VISUAL_BYTES);
    if (!bytes) {
      this.deps.log('warn', 'question picture missing or too large', {
        runId: run.id,
        file: visual.file,
      });
      return null;
    }
    const file = `r${String(round)}-${visual.file}`;
    await mkdir(join(dir, run.id), { recursive: true });
    await writeFile(join(dir, run.id, file), bytes);
    return { ...visual, file };
  }

  private async design(ctx: StageContext): Promise<StageOutcome> {
    const { run } = ctx;
    let project = ctx.project;
    project = await this.ensureRemoteRepo(run, project);
    const ws = await this.workspace(run, project);
    const feedback = await this.gateFeedback(run, 'design');
    await this.clear(ws, GATE_CHECK_PATH);
    await this.agent(
      ctx,
      'architect',
      'Designing the system',
      designPrompt(await this.runContext(run, feedback)),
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
    const taskCount = tasks.split('\n').filter((l) => /^\s*[-*]\s*\[[ xX]\]/.test(l)).length;
    await this.saveGateCheck(run, 'design', await this.agentCheck(ws, 'The Architect'), [
      taskCount > MAX_TASKS && `Big plan: ${String(taskCount)} tasks`,
    ]);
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
      buildPrompt(await this.runContext(run, feedback)),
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

    const settings = await this.deps.settings.get();
    if (settings.rules.noComments) {
      const found = findComments(diff);
      if (found.length > 0) return { type: 'rework', reason: formatComments(found) };
    }

    await this.clear(ws, REVIEW_PATH);
    await this.agent(
      ctx,
      'reviewer',
      'Reviewing the change',
      reviewPrompt({ ...(await this.runContext(run, [])), baseRef: this.base(run) }),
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

    // QA proves each acceptance criterion on the preview; the factory runs the plan and keeps
    // the screenshots as evidence, so the owner can judge the release without reading code.
    let evidence: EvidenceReport;
    try {
      evidence = await this.qaEvidence(
        ctx,
        ws,
        head,
        preview.internalUrl,
        preview.checkUrl,
        preview.url,
      );
    } catch (err) {
      await this.deps.preview.stop(run.id);
      throw err;
    }
    const failed = evidence.checks.filter((c) => c.status === 'failed');
    if (failed.length > 0) {
      await this.deps.preview.stop(run.id);
      return { type: 'rework', reason: formatEvidenceFailures(evidence, 'the preview') };
    }

    const changed = diff
      .split('\n')
      .filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)).length;
    const asked = evidence.checks.filter((c) => c.status === 'not_checked');
    await this.saveGateCheck(
      run,
      'release',
      {
        askOwner: report.askOwner,
        reasons: report.askOwner
          ? report.ownerReasons.length
            ? report.ownerReasons
            : ['The Reviewer asked for you']
          : report.ownerReasons,
      },
      [
        report.risk === 'high' && 'The Reviewer rates the release risk high',
        changed > MAX_CHANGED_LINES && `Large change: ${String(changed)} lines`,
        ...asked.map((c) => `${c.criterion} was not checked automatically: ${c.note ?? ''}`),
      ],
    );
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
    // Done once the app is up and answers its health check: QA already verified this same
    // build against the acceptance criteria on the preview (FR-020, S4-Q63).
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

  private async runContext(run: RunRow, feedback: Feedback[]): Promise<RunContext> {
    const { rules } = await this.deps.settings.get();
    return {
      runId: run.id,
      kind: run.kind,
      title: run.title,
      input: run.input,
      feedback,
      rules,
      ...(this.deps.appsFromDockerfile && { dockerfile: true }),
    };
  }

  private async criteria(run: RunRow) {
    const spec = (await this.deps.store.latestArtifact(run.id, 'spec'))?.content ?? '';
    return parseAcceptanceCriteria(spec);
  }

  /** Remove an agent's scratch output from an earlier attempt, so it can't be read again. */
  private async clear(ws: string, rel: string): Promise<void> {
    await rm(join(ws, rel), { force: true });
  }

  /** The agent's own view of whether the owner needs to look (missing or invalid: ask). */
  private async agentCheck(ws: string, who: string): Promise<GateCheck> {
    const raw = await readWorkspaceFile(ws, GATE_CHECK_PATH);
    const parsed = raw ? GateCheck.safeParse(safeJson(raw)) : null;
    if (parsed?.success) return parsed.data;
    return { askOwner: true, reasons: [`${who} did not say whether you need to look`] };
  }

  /** Record a gate's check for the engine; any rule that fires asks the owner. */
  private async saveGateCheck(
    run: RunRow,
    gate: Gate,
    check: GateCheck,
    rules: (string | false)[],
  ): Promise<void> {
    const fired = rules.filter((r): r is string => typeof r === 'string' && r.length > 0);
    const out: GateCheck =
      fired.length > 0 || check.askOwner
        ? { askOwner: true, reasons: [...fired, ...(check.askOwner ? check.reasons : [])] }
        : check;
    await this.deps.store.setKv(gateCheckKey(run.id, gate), out);
  }

  /** QA writes a plan against the preview; the factory runs it and records the evidence. */
  private async qaEvidence(
    ctx: StageContext,
    ws: string,
    head: string,
    agentUrl: string,
    checkUrl: string,
    url: string,
  ): Promise<EvidenceReport> {
    const { run } = ctx;
    const criteria = await this.criteria(run);
    const failures = await this.deps.store.getKv<string>(`qa-failures:${run.id}`);
    await this.clear(ws, QA_PLAN_PATH);
    await this.agent(
      ctx,
      'qa',
      'Planning the QA checks',
      qaPlanPrompt({
        ...(await this.runContext(
          run,
          failures ? [{ source: 'the last QA run', text: failures }] : [],
        )),
        appUrl: agentUrl,
        criteria,
      }),
      ws,
      { network: 'apps', appUrl: agentUrl },
    );
    const raw = await readWorkspaceFile(ws, QA_PLAN_PATH);
    const plan = raw ? QaPlan.safeParse(safeJson(raw)) : null;
    if (!plan?.success) throw retry(`QA did not write a valid ${QA_PLAN_PATH}`);
    await this.deps.store.setKv(`qa-plan:${run.id}`, plan.data);
    // CI passed on `head` before QA started, so tests QA names are credited only if the
    // workspace still matches that commit.
    const report = await creditTests(
      await this.runEvidence(run, 'preview', checkUrl, url, plan.data, criteria),
      async (file) => {
        const reviewed = await this.deps.git.show(run.projectId, head, file);
        return reviewed !== null && (await readWorkspaceFile(ws, file))?.trim() === reviewed;
      },
    );
    await this.artifact(run, 'evidence', 'QA evidence', 'review', JSON.stringify(report, null, 2));
    const failed = report.checks.some((c) => c.status === 'failed');
    await this.deps.store.setKv(
      `qa-failures:${run.id}`,
      failed ? formatEvidenceFailures(report, 'the preview') : null,
    );
    return report;
  }

  private async runEvidence(
    run: RunRow,
    target: EvidenceReport['target'],
    checkUrl: string,
    url: string,
    plan: QaPlan,
    criteria: { id: string; text: string }[],
  ): Promise<EvidenceReport> {
    try {
      const report = await this.deps.evidence.run({
        runId: run.id,
        target,
        baseUrl: checkUrl,
        plan,
        criteria,
      });
      // The owner sees the address they can open.
      return { ...report, url };
    } catch (err) {
      if (err instanceof EvidenceUnavailableError) {
        throw new Outcome({ type: 'pause', reason: err.message });
      }
      throw err;
    }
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
    extra: { network?: 'agent' | 'apps'; appUrl?: string } = {},
  ): Promise<AgentResult> {
    const stage = MODEL_STAGE[role];
    const model = stage ? await this.deps.settings.model(stage) : undefined;
    const manifest = AppManifest.safeParse(
      safeJson((await readWorkspaceFile(workspaceDir, MANIFEST_PATH)) ?? ''),
    );
    const allowedCommands = agentCommands({
      manifest: manifest.success ? manifest.data : null,
      appUrl: extra.appUrl,
    });
    let result: AgentResult;
    try {
      result = await this.deps.agents.invoke({
        run: ctx.run,
        role,
        task,
        prompt,
        workspaceDir,
        signal: ctx.signal,
        env: await this.deps.secrets.env(ctx.project.id),
        ...(model && { model }),
        ...(extra.network && { network: extra.network }),
        allowedCommands,
      });
    } catch (err) {
      // Missing credentials or a forbidden variable: trying again can't help.
      if (err instanceof AuthPolicyError) {
        throw new Outcome({
          type: 'pause',
          reason: `Claude can't run on the factory: ${err.message}. Fix that, then Resume`,
        });
      }
      throw err;
    }
    if (result.ok) return result;
    const error = result.error;
    if (!error) throw retry('Agent failed without an error');
    switch (error.kind) {
      case 'usage_limit':
        throw new Outcome({ type: 'usage_limit', resetsAt: error.resetsAt });
      case 'auth':
        // The owner gets the fix; the CLI's own words go to the log.
        this.deps.log('warn', 'claude auth failed', { runId: ctx.run.id, error: error.message });
        throw new Outcome({ type: 'pause', reason: CLAUDE_LOGIN_PAUSE });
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
        } else if (
          run.prNumber !== null &&
          (await provider.pullRequestState({ repoUrl: project.repoUrl, number: run.prNumber })) ===
            'merged'
        ) {
          // Resumed after the owner merged a conflicting pull request by hand.
          await git.fetchRemote(project.id, [target]);
          await store.setKv(mergedKey, await git.tip(project.id, target));
          return target;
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
        run.prNumber = pr.number;
        const merged = await mergeWithConflictRecovery(
          { git, provider },
          { projectId: project.id, repoUrl: project.repoUrl, branch, target, pr, title: run.title },
        );
        if (!merged.ok) throw new Outcome({ type: 'pause', reason: merged.reason });
        await git.fetchRemote(project.id, [target]);
        await store.setKv(mergedKey, await git.tip(project.id, target));
      } catch (err) {
        if (err instanceof Outcome) throw err;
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

function formatComments(found: FoundComment[]): string {
  const items = found.slice(0, 40).map((c) => `- ${c.file}:${String(c.line)}: ${c.text}`);
  const more = found.length > 40 ? `\n…and ${String(found.length - 40)} more` : '';
  return `The project's rule is no comments in code. Remove these comments (make the code explain itself with clear names instead):\n${items.join('\n')}${more}`;
}

function formatEvidenceFailures(report: EvidenceReport, where: string): string {
  const items = report.checks
    .filter((c) => c.status === 'failed')
    .map((c) => {
      const steps = c.steps
        .map((s) => `  ${s.ok ? '✓' : '✗'} ${s.text}${s.error ? ` — ${s.error}` : ''}`)
        .join('\n');
      return `- ${c.criterion}: ${c.title}\n${steps}`;
    });
  return `QA's checks failed on ${where} (${report.url}). Fix the app so each passes; if a check looks for something the spec doesn't ask for, make the app match the spec's wording:\n${items.join('\n')}`.slice(
    0,
    8000,
  );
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

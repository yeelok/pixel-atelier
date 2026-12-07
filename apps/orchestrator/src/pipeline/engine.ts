import type {
  AnswerQuestionsRequest,
  CreateRunRequest,
  Gate,
  GateDecisionRequest,
  NotificationKind,
  SettingsDto,
  Stage,
  WorkStage,
} from '@pixel-atelier/events';
import {
  AnswerQuestionsRequest as AnswersSchema,
  GateCheck,
  GateDecisionRequest as GateDecisionSchema,
  checkAnswers,
} from '@pixel-atelier/events';
import { transition } from 'xstate';

import type { ProjectRow, RunRow, Store } from '../db/store.js';
import type { EventBus } from '../events/bus.js';
import type { JobQueue, StageJob } from '../scheduler/queue.js';
import type { UsageState } from '../usage/usage.js';
import type { Watchdog } from '../watchdog/watchdog.js';
import {
  GATE_OF_STAGE,
  STAGE_OF_GATE,
  isWorkStage,
  runMachine,
  type RunMachineContext,
  type RunMachineEvent,
} from './machine.js';
import { BadAnswersError, loadRounds, saveRounds } from './questions.js';

/** What a stage attempt produced. */
export type StageOutcome =
  /** Stage finished; move on. */
  | { type: 'done' }
  /** The PM saved questions for the owner; wait for the answers (FR-033). */
  | { type: 'ask' }
  /** Review or deploy found problems; go back to build with this feedback. */
  | { type: 'rework'; reason: string }
  /** Transient failure; try the stage again (counted by the watchdog). */
  | { type: 'retry'; reason: string }
  /** Needs the owner (bad credentials, broken config). */
  | { type: 'pause'; reason: string }
  /** Plan usage limit: pause everything until the window resets. */
  | { type: 'usage_limit'; resetsAt: Date | null };

export type StageContext = {
  run: RunRow;
  project: ProjectRow;
  stage: WorkStage;
  signal: AbortSignal;
};

export interface StageExecutor {
  execute(ctx: StageContext): Promise<StageOutcome>;
}

/** Side effects that hang off stage changes (previews, cleanup). */
export interface LifecycleHook {
  onTransition(run: RunRow, from: Stage, to: Stage): Promise<void>;
}

export class InvalidTransitionError extends Error {}
export class NotFoundError extends Error {}

type ActiveJob = { controller: AbortController; startedAt: Date; reason: string | null };

export type EngineDeps = {
  store: Store;
  bus: EventBus;
  queue: JobQueue;
  executor: StageExecutor;
  usage: UsageState;
  watchdog: Watchdog;
  hooks?: LifecycleHook[];
  /** Gate policies; without them every gate waits for the owner. */
  settings?: { get(): Promise<SettingsDto> };
  concurrency: number;
  log: (level: 'info' | 'warn' | 'error', msg: string, extra?: Record<string, unknown>) => void;
  now?: () => Date;
};

const GATE_LABEL: Record<Gate, string> = { spec: 'Spec', design: 'Design', release: 'Release' };

/** Where a stage leaves its gate's check (written by the executor, read when the gate opens). */
export const gateCheckKey = (runId: string, gate: Gate) => `gate-check:${runId}:${gate}`;

const NOTIFY_TITLE: Partial<Record<Stage, (r: RunRow) => [NotificationKind, string]>> = {
  questions: (r) => ['gate_ready', `The PM has questions: ${r.title}`],
  gate_spec: (r) => ['gate_ready', `Spec ready for review: ${r.title}`],
  gate_design: (r) => ['gate_ready', `Design ready for review: ${r.title}`],
  gate_release: (r) => ['gate_ready', `Release ready for review: ${r.title}`],
  done: (r) => ['run_done', `Done: ${r.title}`],
  failed: (r) => ['run_failed', `Stopped: ${r.title}`],
};

/**
 * Drives runs through the run machine (architecture §3–4). Transitions for one run are
 * serialized; every transition is persisted before its side effects run, so a restart resumes
 * where it stopped.
 */
export class PipelineEngine {
  private locks = new Map<string, Promise<unknown>>();
  private active = new Map<string, ActiveJob>();
  private watchdogTimer: NodeJS.Timeout | null = null;
  private readonly now: () => Date;

  constructor(private readonly deps: EngineDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // ---------- lifecycle ----------

  async start(opts: { watchdogIntervalMs?: number } = {}): Promise<void> {
    const { queue, concurrency } = this.deps;
    await this.recover();
    await queue.work('stage', concurrency, (job, signal) => this.runStageJob(job, signal));
    await queue.work('resume', 1, async ({ runId }) => {
      await this.autoResume(runId);
    });
    const interval = opts.watchdogIntervalMs ?? 60_000;
    if (interval > 0) {
      this.watchdogTimer = setInterval(() => {
        void this.checkStalled();
      }, interval);
      this.watchdogTimer.unref();
    }
  }

  async shutdown(): Promise<void> {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    await this.deps.queue.stop();
  }

  /** Runs currently held by an agent. */
  activeRunIds(): string[] {
    return [...this.active.keys()];
  }

  // ---------- owner commands ----------

  async createRun(req: CreateRunRequest): Promise<RunRow> {
    const { store, bus } = this.deps;
    let project: ProjectRow | undefined;
    if (req.projectId) {
      project = await store.getProject(req.projectId);
      if (!project) throw new NotFoundError('project not found');
    } else if (req.repoUrl) {
      project =
        (await store.findProjectByRepo(req.repoUrl)) ??
        (await store.createProject({ name: repoName(req.repoUrl), repoUrl: req.repoUrl }));
    } else {
      project = await store.createProject({ name: req.title });
    }
    const run = await store.createRun({
      projectId: project.id,
      title: req.title,
      kind: req.kind,
      input: req.input,
    });
    await store.updateRun(run.id, {
      snapshot: persist({ value: 'queued', context: initialContext() }),
    });
    await bus.emit(
      'run.created',
      { title: run.title, kind: run.kind, ...(project.repoUrl && { repoUrl: project.repoUrl }) },
      { runId: run.id, projectId: project.id },
    );
    return this.send(run.id, { type: 'START' });
  }

  async decideGate(runId: string, gate: Gate, input: GateDecisionRequest): Promise<RunRow> {
    const req = GateDecisionSchema.parse(input);
    return this.withLock(runId, async () => {
      const run = await this.mustRun(runId);
      if (run.stage !== STAGE_OF_GATE[gate]) {
        throw new InvalidTransitionError(`run is not waiting at the ${gate} gate`);
      }
      const open = await this.deps.store.getOpenGate(runId, gate);
      if (!open) throw new InvalidTransitionError(`no open ${gate} gate`);
      await this.deps.store.decideGate(open.id, req.decision, req.comment ?? null, req.comments);
      await this.deps.bus.emit(
        'gate.decided',
        {
          gate,
          decision: req.decision,
          ...(req.comment !== undefined && { comment: req.comment }),
        },
        { runId, projectId: run.projectId },
      );
      return this.applyLocked(
        runId,
        req.decision === 'approved'
          ? { type: 'APPROVE' }
          : { type: 'REJECT', ...(req.comment !== undefined && { comment: req.comment }) },
      );
    });
  }

  /** The owner's answers to the PM's open questions; the PM then writes the spec (FR-033). */
  async answerQuestions(runId: string, input: AnswerQuestionsRequest): Promise<RunRow> {
    const req = AnswersSchema.parse(input);
    return this.withLock(runId, async () => {
      const run = await this.mustRun(runId);
      if (run.stage !== 'questions') {
        throw new InvalidTransitionError('run is not waiting for answers');
      }
      const rounds = await loadRounds(this.deps.store, runId);
      const open = rounds.at(-1);
      if (!open || open.answers) throw new InvalidTransitionError('no open questions');
      const problem = checkAnswers(open.questions, req.answers);
      if (problem) throw new BadAnswersError(problem);
      open.answers = req.answers.filter((a) => open.questions.some((q) => q.id === a.id));
      open.notes = req.notes ?? '';
      open.answeredAt = this.now().toISOString();
      await saveRounds(this.deps.store, runId, rounds);
      await this.deps.bus.emit(
        'questions.answered',
        { round: open.round },
        { runId, projectId: run.projectId },
      );
      return this.applyLocked(runId, { type: 'ANSWER' });
    });
  }

  /** Owner pause, or a watchdog pause. Only work stages can be paused. */
  async pause(runId: string, reason = 'Paused by owner'): Promise<RunRow> {
    const run = await this.mustRun(runId);
    if (!isWorkStage(run.stage as Stage)) {
      throw new InvalidTransitionError(`cannot pause a run in ${run.stage}`);
    }
    this.abortJob(runId, reason);
    return this.send(runId, { type: 'PAUSE', reason });
  }

  async resume(runId: string): Promise<RunRow> {
    const run = await this.mustRun(runId);
    if (run.stage !== 'paused') throw new InvalidTransitionError('run is not paused');
    await this.deps.watchdog.clearFailures(runId);
    if (this.deps.usage.flagged && !this.deps.usage.activeLimit()) await this.deps.usage.resumed();
    return this.send(runId, { type: 'RESUME' });
  }

  /** Abandon a run. Work in progress is stopped first. */
  async stop(runId: string): Promise<RunRow> {
    const run = await this.mustRun(runId);
    if (isWorkStage(run.stage as Stage)) {
      await this.pause(runId, 'Stopped by owner');
    }
    return this.send(runId, { type: 'STOP' });
  }

  // ---------- internals ----------

  private async mustRun(runId: string): Promise<RunRow> {
    const run = await this.deps.store.getRun(runId);
    if (!run) throw new NotFoundError('run not found');
    return run;
  }

  private withLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(runId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(runId, tail);
    void tail.then(() => {
      if (this.locks.get(runId) === tail) this.locks.delete(runId);
    });
    return next;
  }

  private send(runId: string, event: RunMachineEvent): Promise<RunRow> {
    return this.withLock(runId, () => this.applyLocked(runId, event));
  }

  /** Apply an event (caller holds the run's lock). Queued runs start immediately. */
  private async applyLocked(runId: string, event: RunMachineEvent): Promise<RunRow> {
    let run = await this.mustRun(runId);
    let pending: RunMachineEvent | null = event;
    while (pending) {
      const snap = restore(run);
      if (!snap.can(pending)) {
        throw new InvalidTransitionError(`${pending.type} is not allowed in ${run.stage}`);
      }
      const next = step(snap, pending);
      const from = run.stage as Stage;
      const to = next.value;
      run = await this.deps.store.updateRun(runId, {
        stage: to,
        snapshot: persist({ value: to, context: next.context }),
        resumeStage: to === 'paused' ? next.context.resumeTo : null,
        pausedReason: to === 'paused' ? next.context.pausedReason : null,
      });
      const auto = await this.onEnter(run, from, to, pending);
      pending = to === 'queued' ? { type: 'START' } : auto ? { type: 'APPROVE' } : null;
    }
    return run;
  }

  /** Side effects of entering a stage. True when a gate approved itself (no owner needed). */
  private async onEnter(
    run: RunRow,
    from: Stage,
    to: Stage,
    event: RunMachineEvent,
  ): Promise<boolean> {
    const { store, bus, queue } = this.deps;
    const ctx = { runId: run.id, projectId: run.projectId };
    const reason =
      event.type === 'PAUSE' || event.type === 'REWORK'
        ? event.reason
        : event.type === 'REJECT'
          ? 'rejected at gate'
          : undefined;
    await bus.emit('run.stage_changed', { from, to, ...(reason && { reason }) }, ctx);

    if (isWorkStage(to)) {
      const epoch = await store.bumpJobEpoch(run.id);
      await queue.send(
        'stage',
        { runId: run.id, stage: to, epoch },
        {
          singletonKey: `${run.id}:${String(epoch)}`,
        },
      );
    }

    const gate = GATE_OF_STAGE[to];
    let auto = false;
    let asked: GateCheck | null = null;
    if (gate) {
      const opened = await store.openGate(run.id, gate);
      await bus.emit('gate.opened', { gate }, ctx);
      const decision = await this.gateDecision(run, gate);
      if (decision.auto) {
        const comment = `Approved automatically: ${decision.why}`;
        await store.decideGate(opened.id, 'approved', comment, []);
        await bus.emit('gate.decided', { gate, decision: 'approved', comment, auto: true }, ctx);
        auto = true;
      } else {
        asked = decision.check;
      }
    }

    const notify = NOTIFY_TITLE[to];
    if (auto) {
      // Nothing for the owner to do.
    } else if (gate && asked?.reasons[0]) {
      await this.notify(run.id, 'gate_ready', `${GATE_LABEL[gate]} needs you: ${asked.reasons[0]}`);
    } else if (notify) {
      const [kind, title] = notify(run);
      await this.notify(run.id, kind, title);
    } else if (to === 'paused') {
      await this.notify(
        run.id,
        'run_paused',
        `Paused: ${run.title} (${run.pausedReason ?? 'paused'})`,
      );
    }

    for (const hook of this.deps.hooks ?? []) {
      try {
        await hook.onTransition(run, from, to);
      } catch (err) {
        this.deps.log('error', 'lifecycle hook failed', { runId: run.id, err: String(err) });
      }
    }
    return auto;
  }

  /**
   * Whether a gate can approve itself: its policy is "auto", its stage's check found nothing
   * that needs the owner, and the owner has not sent this gate back during the run.
   */
  private async gateDecision(
    run: RunRow,
    gate: Gate,
  ): Promise<{ auto: true; why: string } | { auto: false; check: GateCheck | null }> {
    const { store, settings } = this.deps;
    const check = GateCheck.safeParse(await store.getKv(gateCheckKey(run.id, gate)));
    const found = check.success ? check.data : null;
    if (!settings || (await settings.get()).gates[gate] !== 'auto')
      return { auto: false, check: found };
    if (!found || found.askOwner) return { auto: false, check: found };
    const rejected = (await store.listGates(run.id)).some(
      (g) => g.gate === gate && g.status === 'rejected',
    );
    if (rejected) {
      return { auto: false, check: { askOwner: true, reasons: ['You sent this back before'] } };
    }
    return { auto: true, why: found.reasons.join('; ') || 'nothing needs your review' };
  }

  private async notify(runId: string | null, kind: NotificationKind, title: string): Promise<void> {
    const n = await this.deps.store.addNotification({ runId, kind, title });
    await this.deps.bus.emit(
      'notification.created',
      { notificationId: n.id, kind, title },
      runId ? { runId } : {},
    );
  }

  private abortJob(runId: string, reason: string): void {
    const job = this.active.get(runId);
    if (job && !job.controller.signal.aborted) {
      job.reason = reason;
      job.controller.abort(new Error(reason));
    }
  }

  /** Queue worker: run one stage attempt and apply its outcome. */
  async runStageJob(job: StageJob, queueSignal: AbortSignal): Promise<void> {
    const { store, executor, usage, watchdog, log } = this.deps;
    const run = await store.getRun(job.runId);
    if (!run || run.stage !== job.stage || run.jobEpoch !== job.epoch) return; // stale job
    const project = await store.getProject(run.projectId);
    if (!project) return;

    const limit = usage.activeLimit();
    if (limit) {
      await this.pauseForUsage(run.id, limit);
      return;
    }

    const controller = new AbortController();
    const onQueueAbort = () => {
      controller.abort(new Error('orchestrator shutting down'));
    };
    queueSignal.addEventListener('abort', onQueueAbort, { once: true });
    const activeJob: ActiveJob = { controller, startedAt: this.now(), reason: null };
    this.active.set(run.id, activeJob);

    let outcome: StageOutcome;
    try {
      outcome = await executor.execute({
        run,
        project,
        stage: job.stage,
        signal: controller.signal,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log('error', 'stage attempt crashed', { runId: run.id, stage: job.stage, err: message });
      outcome = { type: 'retry', reason: `Stage crashed: ${message}` };
    } finally {
      this.active.delete(run.id);
      queueSignal.removeEventListener('abort', onQueueAbort);
    }

    // Pause/stop/stall already moved the run on; shutdown leaves the job for recovery.
    if (controller.signal.aborted) return;

    const current = await store.getRun(run.id);
    if (!current || current.stage !== job.stage || current.jobEpoch !== job.epoch) return;

    switch (outcome.type) {
      case 'done':
        await watchdog.clearFailures(run.id);
        await this.send(run.id, { type: 'STAGE_DONE' });
        return;
      case 'ask':
        await watchdog.clearFailures(run.id);
        await this.send(run.id, { type: 'ASK' });
        return;
      case 'rework':
        await this.send(run.id, { type: 'REWORK', reason: outcome.reason });
        return;
      case 'pause':
        await this.send(run.id, { type: 'PAUSE', reason: outcome.reason });
        return;
      case 'usage_limit': {
        const at = await usage.limitHit(outcome.resetsAt);
        await this.pauseForUsage(run.id, at);
        return;
      }
      case 'retry': {
        const { count, shouldPause } = await watchdog.recordFailure(run.id, outcome.reason);
        if (shouldPause) {
          await this.send(run.id, {
            type: 'PAUSE',
            reason: `Same failure ${String(count)} times in a row: ${firstLine(outcome.reason)}`,
          });
          return;
        }
        await this.withLock(run.id, async () => {
          const r = await this.mustRun(run.id);
          if (r.stage !== job.stage) return;
          const epoch = await store.bumpJobEpoch(run.id);
          await this.deps.queue.send(
            'stage',
            { runId: run.id, stage: job.stage, epoch },
            {
              singletonKey: `${run.id}:${String(epoch)}`,
            },
          );
        });
        return;
      }
    }
  }

  private async pauseForUsage(runId: string, resetsAt: Date): Promise<void> {
    await this.send(runId, {
      type: 'PAUSE',
      reason: `Usage limit reached; resumes at ${resetsAt.toISOString()}`,
    });
    await this.deps.queue.send(
      'resume',
      { runId },
      {
        startAfter: resetsAt,
        singletonKey: `resume:${runId}`,
      },
    );
  }

  /** Resume job fired at the usage-window reset. */
  private async autoResume(runId: string): Promise<void> {
    const run = await this.deps.store.getRun(runId);
    if (run?.stage !== 'paused' || !run.pausedReason?.startsWith('Usage limit')) return;
    const limit = this.deps.usage.activeLimit();
    if (limit) {
      // Window was extended; try again later.
      await this.deps.queue.send(
        'resume',
        { runId },
        { startAfter: limit, singletonKey: `resume:${runId}` },
      );
      return;
    }
    await this.deps.usage.resumed();
    await this.send(runId, { type: 'RESUME' });
  }

  /** Watchdog tick: pause runs with no progress for too long (FR-018). */
  async checkStalled(): Promise<void> {
    try {
      const stalled = await this.deps.watchdog.stalled(this.active);
      for (const runId of stalled) {
        const minutes = Math.round(this.deps.watchdog.noProgressMs / 60_000);
        await this.pause(runId, `No progress for ${String(minutes)} minutes`);
      }
    } catch (err) {
      this.deps.log('error', 'watchdog check failed', { err: String(err) });
    }
  }

  /** On boot: reschedule work for runs that were mid-stage when the orchestrator stopped. */
  private async recover(): Promise<void> {
    const { store, queue, usage } = this.deps;
    await usage.load();
    for (const run of await store.unfinishedRuns()) {
      const stage = run.stage as Stage;
      if (isWorkStage(stage)) {
        const epoch = await store.bumpJobEpoch(run.id);
        await queue.send(
          'stage',
          { runId: run.id, stage, epoch },
          {
            singletonKey: `${run.id}:${String(epoch)}`,
          },
        );
        this.deps.log('info', 'rescheduled run after restart', { runId: run.id, stage });
      } else if (stage === 'queued') {
        await this.send(run.id, { type: 'START' });
      } else if (stage === 'paused' && run.pausedReason?.startsWith('Usage limit')) {
        await queue.send(
          'resume',
          { runId: run.id },
          {
            startAfter: usage.activeLimit() ?? this.now(),
            singletonKey: `resume:${run.id}`,
          },
        );
      }
    }
  }
}

function initialContext(): RunMachineContext {
  return { resumeTo: 'spec', pausedReason: null, lastRework: null };
}

type Persisted = { value: Stage; context: RunMachineContext };

function persist(p: Persisted): Persisted {
  return p;
}

function restore(run: RunRow) {
  const saved = run.snapshot as Persisted | null;
  return runMachine.resolveState({
    value: run.stage,
    context: saved?.context ?? initialContext(),
  });
}

/** One pure machine step. */
function step(snap: ReturnType<typeof restore>, event: RunMachineEvent): Persisted {
  const [next] = transition(runMachine, snap, event);
  const value: unknown = next.value;
  const context: RunMachineContext = next.context;
  return { value: value as Stage, context };
}

function repoName(url: string): string {
  const m = /([^/:]+?)(\.git)?\/?$/.exec(url);
  return m?.[1] ?? 'app';
}

function firstLine(s: string): string {
  const line = s.split('\n').find((l) => l.trim()) ?? s;
  return line.length > 200 ? `${line.slice(0, 197)}…` : line;
}

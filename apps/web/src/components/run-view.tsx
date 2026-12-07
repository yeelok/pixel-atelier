'use client';

import type {
  ArtifactDto,
  FactoryEvent,
  Gate,
  InlineComment,
  RunDetailDto,
} from '@pixel-atelier/events';
import { ROLE_LABEL } from '@pixel-atelier/office';
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleStop,
  ExternalLink,
  GitPullRequest,
  Hourglass,
  LoaderCircle,
  Pause,
  Play,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { describeEvent } from '@/lib/describe';
import {
  buildStory,
  roleOfAgent,
  type StepState,
  type StoryRound,
  type StoryStep,
} from '@/lib/story';
import {
  PIPELINE,
  STAGE_LABEL,
  formatCost,
  formatDuration,
  isGate,
  stageTone,
  type GateStage,
} from '@/lib/stages';

import { EvidenceView, evidenceSummary, parseEvidence } from './evidence';
import { AnswersSummary, QuestionsPanel } from './questions';
import { useFactory } from './factory-context';
import { DiffView, DocReview, Markdown, type Comments, type Finding } from './review';
import { Badge, Button, Card, CardHeader, CardTitle, Empty, ErrorText, Textarea } from './ui';

const GATE_OF: Record<GateStage, Gate> = {
  gate_spec: 'spec',
  gate_design: 'design',
  gate_release: 'release',
};

/** Event types after which the run detail is reloaded. */
const RELOAD_ON = new Set<FactoryEvent['type']>([
  'run.stage_changed',
  'artifact.created',
  'gate.opened',
  'gate.decided',
  'questions.asked',
  'questions.answered',
  'preview.ready',
  'deploy.succeeded',
  'tests.result',
  'run.usage_updated',
]);

export function RunView({ id }: { id: string }) {
  const { subscribe } = useFactory();
  const [run, setRun] = useState<RunDetailDto | null>(null);
  const [events, setEvents] = useState<FactoryEvent[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRun(await api.run(id));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [id]);

  useEffect(() => {
    void load();
    void api.runEvents(id).then(setEvents, () => undefined);
  }, [id, load]);

  useEffect(
    () =>
      subscribe((e) => {
        if (e.runId !== id) return;
        setEvents((prev) => (prev.some((p) => p.id === e.id) ? prev : [...prev.slice(-999), e]));
        if (RELOAD_ON.has(e.type)) void load();
      }),
    [id, load, subscribe],
  );

  const story = useMemo(() => (run ? buildStory(run, events) : []), [run, events]);

  if (error && !run) return <ErrorText error={error} />;
  if (!run) return <p className="text-sm text-fg-muted">Loading…</p>;

  return (
    <div className="space-y-5">
      <RunHeader run={run} onChange={load} />
      <Progress run={run} story={story} />
      <NeedsYou run={run} story={story} onChange={load} />
      <Story run={run} story={story} />
    </div>
  );
}

function RunHeader({ run, onChange }: { run: RunDetailDto; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const working = ['spec', 'design', 'build', 'review', 'deploy'].includes(run.stage);
  const canStop = run.stage === 'paused' || run.stage === 'queued' || isGate(run.stage);
  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold">{run.title}</h1>
          <Badge tone={stageTone(run.stage)} data-testid="run-stage">
            {STAGE_LABEL[run.stage]}
          </Badge>
        </div>
        <p className="mt-1 text-sm text-fg-muted">
          {run.project.name} · {run.kind === 'greenfield' ? 'New app' : 'Change'}
          {run.branch && (
            <>
              {' '}
              · <code className="font-mono text-xs">{run.branch}</code>
            </>
          )}
          {' · '}
          {formatCost(run.usage.costUsd)} · {formatDuration(run.usage.durationMs)} ·{' '}
          {run.usage.turns} turns
        </p>
        <RunLinks run={run} />
      </div>
      <div className="flex items-center gap-2">
        {working && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void act(() => api.pause(run.id))}
          >
            <Pause size={14} aria-hidden /> Pause
          </Button>
        )}
        {run.stage === 'paused' && (
          <Button size="sm" disabled={busy} onClick={() => void act(() => api.resume(run.id))}>
            <Play size={14} aria-hidden /> Resume
          </Button>
        )}
        {canStop && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Stop this run for good? It will be marked failed.'))
                void act(() => api.stop(run.id));
            }}
          >
            <Square size={14} aria-hidden /> Stop
          </Button>
        )}
        <ErrorText error={error} />
      </div>
    </div>
  );
}

function RunLinks({ run }: { run: RunDetailDto }) {
  if (!run.previewUrl && !run.prUrl) return null;
  const link = 'inline-flex items-center gap-1 text-accent hover:underline';
  return (
    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {run.previewUrl && (
        <a href={run.previewUrl} target="_blank" rel="noreferrer" className={link}>
          <ExternalLink size={13} aria-hidden /> Preview
        </a>
      )}
      {run.prUrl && (
        <a href={run.prUrl} target="_blank" rel="noreferrer" className={link}>
          <GitPullRequest size={13} aria-hidden /> Pull request
        </a>
      )}
    </p>
  );
}

/** Where the run is in the pipeline: done stages ticked, the current (or last) one marked. */
function Progress({ run, story }: { run: RunDetailDto; story: StoryRound[] }) {
  const last = story.at(-1)?.steps.at(-1);
  const at =
    run.stage === 'paused' || run.stage === 'failed'
      ? (run.resumeStage ?? last?.stage ?? 'queued')
      : run.stage;
  const idx = PIPELINE.indexOf(at);
  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs" aria-label="Pipeline">
      {PIPELINE.filter((s) => s !== 'queued').map((s, i, list) => {
        const done = run.stage === 'done' || (idx >= 0 && PIPELINE.indexOf(s) < idx);
        const current = s === at && run.stage !== 'done';
        return (
          <li key={s} className="flex items-center gap-1">
            <span
              aria-current={current ? 'step' : undefined}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 whitespace-nowrap',
                done && 'text-good',
                !done && !current && 'text-fg-muted',
                current && 'font-semibold',
                current && run.stage === 'failed' && 'bg-bad/15 text-bad',
                current && run.stage === 'paused' && 'bg-warn/15 text-warn',
                current &&
                  run.stage !== 'failed' &&
                  run.stage !== 'paused' &&
                  (isGate(s) ? 'bg-gate/15 text-gate' : 'bg-accent/15 text-accent'),
              )}
            >
              {done && <Check size={12} aria-hidden />}
              {STAGE_LABEL[s]}
            </span>
            {i < list.length - 1 && (
              <span className="text-fg-muted/50" aria-hidden>
                ›
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** What the run needs from you now, or how it ended. */
function NeedsYou({
  run,
  story,
  onChange,
}: {
  run: RunDetailDto;
  story: StoryRound[];
  onChange: () => Promise<void>;
}) {
  const open = run.questions.at(-1);
  if (run.stage === 'questions' && open && !open.answers) {
    return <QuestionsPanel key={open.round} run={run} round={open} onDone={onChange} />;
  }
  if (isGate(run.stage)) {
    return (
      <>
        {run.stage === 'gate_spec' && <AnswersSummary rounds={run.questions} />}
        <GatePanel
          key={`${run.stage}-${String(run.gates.length)}`}
          run={run}
          stage={run.stage}
          onDone={onChange}
        />
      </>
    );
  }
  const last = story.at(-1)?.steps.at(-1);
  if (run.stage === 'paused') {
    return (
      <Notice tone="warn" title={`Paused at ${STAGE_LABEL[run.resumeStage ?? 'queued']}`}>
        <p className="whitespace-pre-wrap">{run.pausedReason ?? 'Paused by you.'}</p>
        <p className="mt-2 text-xs opacity-80">Fix the cause, then Resume. Stop ends the run.</p>
      </Notice>
    );
  }
  if (run.stage === 'failed') {
    return (
      <Notice tone="bad" title={`Stopped at ${last ? STAGE_LABEL[last.stage] : 'the start'}`}>
        {last?.note && <p className="whitespace-pre-wrap">{last.note}</p>}
      </Notice>
    );
  }
  if (run.stage === 'done') return <Report run={run} />;
  return null;
}

/**
 * The final report of a shipped run: the deployed app and QA's evidence for the build that
 * shipped, from the preview. Runs before S4-Q63 also checked the live app; that report is not
 * shown, since one run's check of a stale app read as a failed release.
 */
function Report({ run }: { run: RunDetailDto }) {
  const { deployments } = useFactory();
  const app = deployments.find((d) => d.runId === run.id && d.status !== 'failed');
  const shown = [...run.artifacts]
    .reverse()
    .find((a) => a.kind === 'evidence' && a.stage !== 'deploy');
  const content = useArtifacts(run.id, shown ? [shown.id] : []);
  const report = parseEvidence(content[shown?.id ?? '']);
  const failed = report?.checks.some((c) => c.status === 'failed') ?? false;
  return (
    <Card className="border-good/50" data-testid="run-report">
      <CardHeader className="bg-good/10">
        <CardTitle>Shipped</CardTitle>
        {report && (
          <span className={cn('text-xs', failed ? 'text-bad' : 'text-fg-muted')}>
            {evidenceSummary(report)}
          </span>
        )}
      </CardHeader>
      <div className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Fact label="App">
            {app ? (
              <a
                href={app.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                Open the app <ExternalLink size={12} aria-hidden />
              </a>
            ) : (
              <span className="text-fg-muted">See Projects</span>
            )}
          </Fact>
          <Fact label="Tests">
            {run.tests ? (
              <span className={run.tests.failed ? 'text-bad' : 'text-good'}>
                {run.tests.passed} passed
                {run.tests.failed ? `, ${String(run.tests.failed)} failed` : ''}
              </span>
            ) : (
              '—'
            )}
          </Fact>
          <Fact label="Code">
            {run.prUrl ? (
              <a
                href={run.prUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                Pull request <GitPullRequest size={12} aria-hidden />
              </a>
            ) : (
              <span className="text-fg-muted">Reviewed by the team</span>
            )}
          </Fact>
          <Fact label="Spent">
            {formatCost(run.usage.costUsd)} · {formatDuration(run.usage.durationMs)}
          </Fact>
        </div>
        {report ? (
          <EvidenceView runId={run.id} report={report} />
        ) : shown ? (
          <p className="text-sm text-fg-muted">Loading the evidence…</p>
        ) : (
          <p className="text-sm text-fg-muted">This run has no QA evidence.</p>
        )}
      </div>
    </Card>
  );
}

function Notice({
  tone,
  title,
  children,
}: {
  tone: 'warn' | 'bad' | 'good';
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        'rounded-lg border px-4 py-3 text-sm',
        tone === 'warn' && 'border-warn/40 bg-warn/10 text-warn',
        tone === 'bad' && 'border-bad/40 bg-bad/10 text-bad',
        tone === 'good' && 'border-good/40 bg-good/10 text-good',
      )}
    >
      <p className="mb-1 font-semibold">{title}</p>
      <div className="max-h-48 overflow-y-auto text-fg">{children}</div>
    </div>
  );
}

/** Content of artifacts, fetched on demand and cached per id. */
function useArtifacts(runId: string, ids: string[]) {
  const [map, setMap] = useState<Record<string, ArtifactDto>>({});
  const key = ids.join(',');
  useEffect(() => {
    let alive = true;
    void Promise.all(
      key
        .split(',')
        .filter(Boolean)
        .map((id) => api.artifact(runId, id)),
    ).then(
      (list) => {
        if (alive) setMap(Object.fromEntries(list.map((a) => [a.id, a])));
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [runId, key]);
  return map;
}

function latest<T extends { kind: string }>(list: T[], kind: string): T | undefined {
  return [...list].reverse().find((a) => a.kind === kind);
}

function parseFindings(review: ArtifactDto | undefined): { summary: string; findings: Finding[] } {
  if (!review) return { summary: '', findings: [] };
  try {
    const r = JSON.parse(review.content) as { summary?: string; findings?: Finding[] };
    return { summary: r.summary ?? '', findings: r.findings ?? [] };
  } catch {
    return { summary: '', findings: [] };
  }
}

function GatePanel({
  run,
  stage,
  onDone,
}: {
  run: RunDetailDto;
  stage: GateStage;
  onDone: () => Promise<void>;
}) {
  const gate = GATE_OF[stage];
  const [list, setList] = useState<InlineComment[]>([]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const comments: Comments = useMemo(
    () => ({
      list,
      add: (c) => {
        setList((l) => [...l, c]);
      },
      remove: (c) => {
        setList((l) => l.filter((x) => x !== c));
      },
    }),
    [list],
  );

  // Show the newest documents of the stage that produced this gate.
  const shown = useMemo(() => {
    const a = run.artifacts;
    if (gate === 'spec') return [latest(a, 'spec')].filter((x) => x !== undefined);
    if (gate === 'design') {
      // Each design attempt writes "Design", then its ADRs, then the plan: show the latest attempt.
      const start = [...a].reverse().find((x) => x.kind === 'design' && x.title === 'Design');
      return start ? a.filter((x) => x.stage === 'design' && x.createdAt >= start.createdAt) : [];
    }
    return [
      latest(a, 'evidence'),
      latest(a, 'diff'),
      latest(a, 'review'),
      latest(a, 'tests'),
    ].filter((x) => x !== undefined);
  }, [run.artifacts, gate]);
  const content = useArtifacts(
    run.id,
    shown.map((x) => x.id),
  );

  const decide = async (decision: 'approved' | 'rejected') => {
    setBusy(true);
    setError(null);
    try {
      await api.decideGate(run.id, gate, {
        decision,
        ...(comment.trim() && { comment: comment.trim() }),
        comments: decision === 'rejected' ? list : [],
      });
      await onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const review = parseFindings(content[latest(shown, 'review')?.id ?? '']);
  const diff = latest(shown, 'diff');
  const evidence = parseEvidence(content[latest(shown, 'evidence')?.id ?? '']);
  const [showCode, setShowCode] = useState(false);
  const check = run.gateChecks[gate];

  return (
    <Card className="border-gate/50" data-testid="gate-panel">
      <CardHeader className="bg-gate/10">
        <CardTitle>
          {gate === 'spec' && 'Review the spec'}
          {gate === 'design' && 'Review the design and tech stack'}
          {gate === 'release' && 'Review the release'}
        </CardTitle>
        <span className="text-xs text-fg-muted">
          {gate === 'release'
            ? 'Check the evidence and the app'
            : 'Hover a block or line to comment'}
        </span>
      </CardHeader>
      <div className="space-y-6 p-4">
        {check?.askOwner && check.reasons.length > 0 && (
          <section aria-label="Why you're asked" className="rounded-md bg-gate/10 p-3 text-sm">
            <p className="mb-1 font-medium">Why you&apos;re asked</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {check.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </section>
        )}
        {gate === 'release' && <ReleaseFacts run={run} />}
        {gate === 'release' && evidence && (
          <section>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
              QA evidence
            </h3>
            <EvidenceView runId={run.id} report={evidence} />
          </section>
        )}
        {gate !== 'release' &&
          shown.map((a) => (
            <section key={a.id}>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
                {a.title}
              </h3>
              {content[a.id] ? (
                <DocReview
                  artifactId={a.id}
                  content={content[a.id]?.content ?? ''}
                  comments={comments}
                />
              ) : (
                <p className="text-sm text-fg-muted">Loading…</p>
              )}
            </section>
          ))}
        {gate === 'release' && review.summary && (
          <section>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
              Code review
            </h3>
            <p className="text-sm">{review.summary}</p>
          </section>
        )}
        {gate === 'release' && diff && (
          <section>
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showCode}
              onClick={() => {
                setShowCode((v) => !v);
              }}
            >
              <ChevronDown
                size={14}
                aria-hidden
                className={cn('transition-transform', !showCode && '-rotate-90')}
              />
              {showCode ? 'Hide code changes' : 'Show code changes'}
            </Button>
            {!showCode ? null : content[diff.id] ? (
              <DiffView
                artifactId={diff.id}
                content={content[diff.id]?.content ?? ''}
                findings={review.findings}
                comments={comments}
              />
            ) : (
              <p className="text-sm text-fg-muted">Loading…</p>
            )}
          </section>
        )}
        <div className="space-y-2 border-t border-line pt-4">
          <Textarea
            rows={3}
            aria-label="Overall comment"
            placeholder={
              list.length
                ? 'Anything else? (optional)'
                : 'Overall comment (needed to request changes without inline comments)'
            }
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-fg-muted">
              {list.length} inline comment{list.length === 1 ? '' : 's'}
            </span>
            <ErrorText error={error} />
            <div className="ml-auto flex gap-2">
              <Button
                variant="secondary"
                disabled={busy || (!comment.trim() && list.length === 0)}
                onClick={() => void decide('rejected')}
              >
                <X size={16} aria-hidden /> Request changes
              </Button>
              <Button disabled={busy} onClick={() => void decide('approved')}>
                <Check size={16} aria-hidden /> Approve{gate === 'release' ? ' and deploy' : ''}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

function ReleaseFacts({ run }: { run: RunDetailDto }) {
  const t = run.tests;
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      <Fact label="Preview">
        {run.previewUrl ? (
          <a
            href={run.previewUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-accent hover:underline"
          >
            Open app <ExternalLink size={12} aria-hidden />
          </a>
        ) : (
          <span className="text-fg-muted">Not running</span>
        )}
      </Fact>
      <Fact label="Tests">
        {t ? (
          <span className={t.failed ? 'text-bad' : 'text-good'}>
            {t.passed} passed{t.failed ? `, ${String(t.failed)} failed` : ''}
            {t.skipped ? `, ${String(t.skipped)} skipped` : ''}
          </span>
        ) : (
          '—'
        )}
      </Fact>
      <Fact label="Coverage">
        {t?.coveragePercent != null ? `${t.coveragePercent.toFixed(1)}%` : '—'}
      </Fact>
      <Fact label="Spent">
        {formatCost(run.usage.costUsd)} · {formatDuration(run.usage.durationMs)}
      </Fact>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-line px-3 py-2">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="text-sm font-medium">{children}</div>
    </div>
  );
}

/** The run as rounds of steps, newest first; each step opens to its documents and activity. */
function Story({ run, story }: { run: RunDetailDto; story: StoryRound[] }) {
  if (story.length === 0) return <Empty>Waiting for the team…</Empty>;
  const live = !['done', 'failed', 'paused'].includes(run.stage);
  return (
    <div className="space-y-5" data-testid="run-story">
      {[...story].reverse().map((round, ri) => (
        <section key={round.n} aria-label={`Round ${String(round.n)}`}>
          {story.length > 1 && (
            <div className="mb-2">
              <h3 className="text-xs font-semibold tracking-wide text-fg-muted uppercase">
                Round {round.n}
                {ri === 0 && ' · latest'}
              </h3>
              {round.cause && (
                <p className="mt-0.5 line-clamp-2 text-xs text-fg-muted" title={round.cause}>
                  Went back because: {round.cause}
                </p>
              )}
            </div>
          )}
          <ol className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {[...round.steps].reverse().map((step, si) => (
              <StepRow
                key={step.key}
                runId={run.id}
                step={step}
                current={live && ri === 0 && si === 0}
              />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

const STATE_ICON: Record<StepState, { icon: typeof Check; className: string; label: string }> = {
  working: { icon: LoaderCircle, className: 'animate-spin text-accent', label: 'In progress' },
  done: { icon: CircleCheck, className: 'text-good', label: 'Done' },
  approved: { icon: CircleCheck, className: 'text-good', label: 'Approved' },
  waiting: { icon: Hourglass, className: 'text-gate', label: 'Waiting for you' },
  rejected: { icon: Undo2, className: 'text-warn', label: 'You sent it back' },
  sent_back: { icon: Undo2, className: 'text-warn', label: 'Sent back' },
  paused: { icon: Pause, className: 'text-warn', label: 'Paused' },
  failed: { icon: CircleAlert, className: 'text-bad', label: 'Failed' },
  stopped: { icon: CircleStop, className: 'text-bad', label: 'Stopped' },
};

function StepRow({ runId, step, current }: { runId: string; step: StoryStep; current: boolean }) {
  const [open, setOpen] = useState(current);
  const { icon: Icon, className, label } = STATE_ICON[step.state];
  const who = step.agents
    .map((id) => {
      const role = roleOfAgent(id);
      const name = role in ROLE_LABEL ? ROLE_LABEL[role as keyof typeof ROLE_LABEL] : role;
      return id.startsWith('temp-') ? `${name} (temp)` : name;
    })
    .join(', ');
  const ms = step.endedAt ? Date.parse(step.endedAt) - Date.parse(step.startedAt) : null;
  const lines = step.events
    .map((e) => ({ e, text: describeEvent(e) }))
    .filter((x): x is { e: FactoryEvent; text: string } => x.text !== null);
  const latest = lines.at(-1)?.text;
  const gateNote = isGate(step.stage) ? step.note : null;
  return (
    <li className={cn(current && 'bg-accent/5')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-muted/60"
      >
        <Icon size={18} className={cn('mt-0.5 shrink-0', className)} aria-label={label} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-medium">{STAGE_LABEL[step.stage]}</span>
            {who && <span className="text-xs text-fg-muted">{who}</span>}
            {ms !== null && ms >= 1000 && (
              <span className="text-xs text-fg-muted tabular-nums">{formatDuration(ms)}</span>
            )}
          </span>
          <span className="block truncate text-xs text-fg-muted">
            {current && latest
              ? latest
              : gateNote
                ? `${label}: ${gateNote}`
                : step.summary && step.state !== 'sent_back'
                  ? step.summary
                  : step.note
                    ? `${label}: ${step.note.split('\n')[0] ?? ''}`
                    : label}
          </span>
        </span>
        <ChevronDown
          size={14}
          className={cn('mt-1 shrink-0 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && <StepDetail runId={runId} step={step} lines={lines} />}
    </li>
  );
}

function StepDetail({
  runId,
  step,
  lines,
}: {
  runId: string;
  step: StoryStep;
  lines: { e: FactoryEvent; text: string }[];
}) {
  const [doc, setDoc] = useState<string | null>(null);
  const map = useArtifacts(runId, doc ? [doc] : []);
  const a = doc ? map[doc] : undefined;
  return (
    <div className="space-y-3 border-t border-line bg-muted/30 px-3 py-3 text-sm">
      {step.note && (
        <pre className="max-h-48 overflow-auto rounded bg-bg p-2 font-mono text-xs whitespace-pre-wrap">
          {step.note}
        </pre>
      )}
      {step.artifacts.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {step.artifacts.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={doc === x.id}
              onClick={() => {
                setDoc(doc === x.id ? null : x.id);
              }}
              className={cn(
                'rounded-md border px-2 py-1 text-xs',
                doc === x.id ? 'border-accent bg-accent/10 text-accent' : 'border-line bg-bg',
              )}
            >
              {x.title}
            </button>
          ))}
        </div>
      )}
      {doc &&
        (a ? (
          <div className="rounded-md border border-line bg-bg p-3">
            <ArtifactBody artifact={a} />
          </div>
        ) : (
          <p className="text-xs text-fg-muted">Loading…</p>
        ))}
      {lines.length > 0 && (
        <ol className="max-h-56 space-y-0.5 overflow-y-auto text-xs" data-testid="activity">
          {[...lines].reverse().map(({ e, text }) => (
            <li key={e.id} className="flex gap-2">
              <time className="shrink-0 text-fg-muted tabular-nums" dateTime={e.ts}>
                {new Date(e.ts).toLocaleTimeString()}
              </time>
              <span className="break-words">{text}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ArtifactBody({ artifact }: { artifact: ArtifactDto }) {
  switch (artifact.kind) {
    case 'evidence': {
      const report = parseEvidence(artifact);
      return report ? (
        <EvidenceView runId={artifact.runId} report={report} />
      ) : (
        <pre className="max-h-96 overflow-auto rounded bg-muted p-3 font-mono text-xs">
          {pretty(artifact.content)}
        </pre>
      );
    }
    case 'spec':
    case 'design':
    case 'plan':
      return <Markdown text={artifact.content} />;
    case 'diff':
      return <DiffView artifactId={artifact.id} content={artifact.content} />;
    case 'tests':
      return <TestsBody text={artifact.content} />;
    case 'review':
      return <ReviewBody artifact={artifact} />;
    case 'log':
      return (
        <pre className="max-h-96 overflow-auto rounded bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
          {artifact.content}
        </pre>
      );
    default:
      return (
        <pre className="max-h-96 overflow-auto rounded bg-muted p-3 font-mono text-xs">
          {pretty(artifact.content)}
        </pre>
      );
  }
}

function TestsBody({ text }: { text: string }) {
  let t: {
    passed?: number;
    failed?: number;
    skipped?: number;
    durationMs?: number;
    coveragePercent?: number | null;
  };
  try {
    t = JSON.parse(text) as typeof t;
  } catch {
    return <pre className="font-mono text-xs whitespace-pre-wrap">{text}</pre>;
  }
  return (
    <p className={cn('text-sm', t.failed ? 'text-bad' : 'text-good')}>
      {t.passed ?? 0} passed
      {t.failed ? `, ${String(t.failed)} failed` : ''}
      {t.skipped ? `, ${String(t.skipped)} skipped` : ''}
      {t.durationMs !== undefined && ` in ${formatDuration(t.durationMs)}`}
      {t.coveragePercent != null && ` · coverage ${t.coveragePercent.toFixed(1)}%`}
    </p>
  );
}

const SEVERITY_TONE: Record<Finding['severity'], string> = {
  blocker: 'text-bad',
  major: 'text-warn',
  minor: 'text-fg-muted',
  nit: 'text-fg-muted',
};

function ReviewBody({ artifact }: { artifact: ArtifactDto }) {
  const { summary, findings } = parseFindings(artifact);
  if (!summary && findings.length === 0) return <Markdown text={artifact.content} />;
  return (
    <div className="space-y-2 text-sm">
      {summary && <p>{summary}</p>}
      {findings.length === 0 ? (
        <p className="text-good">No findings.</p>
      ) : (
        <ul className="space-y-1">
          {findings.map((f, i) => (
            <li key={i} className="flex gap-2">
              <span
                className={cn(
                  'w-14 shrink-0 text-xs font-semibold uppercase',
                  SEVERITY_TONE[f.severity],
                )}
              >
                {f.severity}
              </span>
              <span className="min-w-0">
                <code className="font-mono text-xs">
                  {f.file}:{f.line}
                </code>{' '}
                {f.comment}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

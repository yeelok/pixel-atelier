'use client';

import type {
  ArtifactDto,
  FactoryEvent,
  Gate,
  InlineComment,
  RunDetailDto,
} from '@pixel-atelier/events';
import { Check, ChevronDown, ExternalLink, Pause, Play, Square, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { describeEvent } from '@/lib/describe';
import {
  PIPELINE,
  STAGE_LABEL,
  formatCost,
  formatDuration,
  isGate,
  stageTone,
  type GateStage,
} from '@/lib/stages';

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

  if (error && !run) return <ErrorText error={error} />;
  if (!run) return <p className="text-sm text-fg-muted">Loading…</p>;

  return (
    <div className="space-y-6">
      <RunHeader run={run} onChange={load} />
      <Stepper run={run} />
      {isGate(run.stage) && (
        <GatePanel
          key={`${run.stage}-${String(run.gates.length)}`}
          run={run}
          stage={run.stage}
          onDone={load}
        />
      )}
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Artifacts run={run} />
        <Activity events={events} />
      </div>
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
        {run.pausedReason && (
          <p className="mt-2 rounded-md bg-warn/10 px-3 py-2 text-sm whitespace-pre-wrap text-warn">
            Paused: {run.pausedReason}
          </p>
        )}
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

function Stepper({ run }: { run: RunDetailDto }) {
  const at = run.stage === 'paused' ? (run.resumeStage ?? 'queued') : run.stage;
  const idx = PIPELINE.indexOf(at);
  return (
    <ol className="flex gap-1 overflow-x-auto pb-1" aria-label="Pipeline">
      {PIPELINE.map((s, i) => {
        const done = run.stage === 'done' || (idx >= 0 && i < idx);
        const current = i === idx && run.stage !== 'done';
        return (
          <li
            key={s}
            aria-current={current ? 'step' : undefined}
            className={cn(
              'flex-1 rounded-md border px-2 py-1.5 text-center text-xs whitespace-nowrap',
              done && 'border-good/40 bg-good/10 text-good',
              current &&
                (isGate(s)
                  ? 'border-gate bg-gate/15 font-semibold text-gate'
                  : 'border-accent bg-accent/10 font-semibold text-accent'),
              current && run.stage === 'paused' && 'border-warn bg-warn/10 text-warn',
              !done && !current && 'border-line text-fg-muted',
              current && run.stage === 'failed' && 'border-bad bg-bad/10 text-bad',
            )}
          >
            {STAGE_LABEL[s]}
          </li>
        );
      })}
    </ol>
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
    return [latest(a, 'diff'), latest(a, 'review'), latest(a, 'tests')].filter(
      (x) => x !== undefined,
    );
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

  return (
    <Card className="border-gate/50" data-testid="gate-panel">
      <CardHeader className="bg-gate/10">
        <CardTitle>
          {gate === 'spec' && 'Review the spec'}
          {gate === 'design' && 'Review the design and tech stack'}
          {gate === 'release' && 'Review the release'}
        </CardTitle>
        <span className="text-xs text-fg-muted">Hover a block or line to comment</span>
      </CardHeader>
      <div className="space-y-6 p-4">
        {gate === 'release' && <ReleaseFacts run={run} />}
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
        {gate === 'release' && diff && (
          <section>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">
              Code changes and review
            </h3>
            {review.summary && <p className="mb-3 text-sm">{review.summary}</p>}
            {content[diff.id] ? (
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

function Artifacts({ run }: { run: RunDetailDto }) {
  const [open, setOpen] = useState<string | null>(null);
  const map = useArtifacts(run.id, open ? [open] : []);
  const a = open ? map[open] : undefined;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Documents and results</CardTitle>
      </CardHeader>
      {run.artifacts.length === 0 ? (
        <Empty>Nothing produced yet.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {[...run.artifacts].reverse().map((x) => (
            <li key={x.id}>
              <button
                type="button"
                aria-expanded={open === x.id}
                onClick={() => {
                  setOpen(open === x.id ? null : x.id);
                }}
                className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm hover:bg-muted/60"
              >
                <Badge>{x.kind}</Badge>
                <span className="flex-1 truncate">{x.title}</span>
                <span className="text-xs text-fg-muted">{STAGE_LABEL[x.stage]}</span>
                <ChevronDown
                  size={14}
                  className={cn('transition-transform', open === x.id && 'rotate-180')}
                  aria-hidden
                />
              </button>
              {open === x.id && (
                <div className="border-t border-line px-4 py-3">
                  {a ? (
                    <ArtifactBody artifact={a} />
                  ) : (
                    <p className="text-sm text-fg-muted">Loading…</p>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ArtifactBody({ artifact }: { artifact: ArtifactDto }) {
  switch (artifact.kind) {
    case 'spec':
    case 'design':
    case 'plan':
      return <Markdown text={artifact.content} />;
    case 'diff':
      return <DiffView artifactId={artifact.id} content={artifact.content} />;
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

function pretty(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function Activity({ events }: { events: FactoryEvent[] }) {
  const lines = events
    .map((e) => ({ e, text: describeEvent(e) }))
    .filter((x): x is { e: FactoryEvent; text: string } => x.text !== null)
    .slice(-200)
    .reverse();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Live activity</CardTitle>
      </CardHeader>
      {lines.length === 0 ? (
        <Empty>Waiting for the team…</Empty>
      ) : (
        <ol
          className="max-h-[32rem] space-y-1 overflow-y-auto px-4 py-3 text-xs"
          data-testid="activity"
        >
          {lines.map(({ e, text }) => (
            <li key={e.id} className="flex gap-2">
              <time className="shrink-0 text-fg-muted tabular-nums" dateTime={e.ts}>
                {new Date(e.ts).toLocaleTimeString()}
              </time>
              <span className="break-words">{text}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

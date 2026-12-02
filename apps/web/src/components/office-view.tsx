'use client';

import type { FactoryEvent, ProjectDto, RunDto } from '@pixel-atelier/events';
import {
  ROLE_LABEL,
  ZONES,
  applyEvent,
  emptyOffice,
  fromSnapshot,
  playReplay,
  removeAgent,
  replaySchedule,
  type OfficeState,
  type ZoneId,
} from '@pixel-atelier/office';
import type { OfficeRenderer, OfficeSelection } from '@pixel-atelier/office/renderer';
import { LayoutList, Maximize, Volume2, VolumeX } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { PIPELINE, STAGE_LABEL, isGate, stageTone } from '@/lib/stages';

import { useFactory } from './factory-context';
import { Badge, Button, Card, CardHeader, CardTitle, Empty } from './ui';

const SOUND_KEY = 'pa.office.sound';
const VIEW_KEY = 'pa.office.view';

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable (private mode); the setting just won't stick.
  }
}

/** A soft two-note chime for a gate landing on your desk (off by default). */
function chime(): void {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.5);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.55);
    });
  } catch {
    // No audio available.
  }
}

export function OfficeView() {
  const factory = useFactory();
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [office, setOffice] = useState<OfficeState>(emptyOffice);
  const [view, setView] = useState<'office' | 'list'>('office');
  const [sound, setSound] = useState(false);
  const [selected, setSelected] = useState<OfficeSelection | null>(null);
  const [follow, setFollow] = useState<string>('');
  const [replay, setReplay] = useState<{ runId: string; cancel: () => void } | null>(null);
  const replaying = useRef(false);
  const lastArrivals = useRef(0);

  useEffect(() => {
    setView(load(VIEW_KEY) === 'list' ? 'list' : 'office');
    setSound(load(SOUND_KEY) === 'on');
  }, []);

  const { agents, runs, usage, deployments, subscribe, refresh } = factory;
  useEffect(() => {
    void api.projects().then(setProjects, () => undefined);
  }, [runs.length]);

  // Authoritative data from the API, keeping live-only details (bubbles, monitors).
  useEffect(() => {
    if (replaying.current) return;
    setOffice((prev) => fromSnapshot({ agents, runs, projects, usage, deployments }, prev));
  }, [agents, runs, projects, usage, deployments]);

  useEffect(
    () =>
      subscribe((e) => {
        if (!replaying.current) setOffice((s) => applyEvent(s, e, Date.now()));
      }),
    [subscribe],
  );

  useEffect(() => {
    if (office.gateArrivals > lastArrivals.current && sound && !replaying.current) chime();
    lastArrivals.current = office.gateArrivals;
  }, [office.gateArrivals, sound]);

  const startReplay = useCallback(
    async (runId: string) => {
      replay?.cancel();
      const events = await api.runEvents(runId);
      replaying.current = true;
      // Everyone back at their desk, then the run plays at 10×.
      let s = fromSnapshot({
        agents: agents
          .filter((a) => !a.temp)
          .map((a) => ({ ...a, status: 'idle' as const, runId: null, task: null })),
        runs: [],
        projects,
        usage: null,
        deployments: [],
      });
      setOffice(s);
      const cancel = playReplay(
        replaySchedule(events),
        (e: FactoryEvent) => {
          s = applyEvent(s, e, Date.now());
          setOffice(s);
        },
        () => {
          replaying.current = false;
          setReplay(null);
          void refresh();
        },
      );
      setReplay({ runId, cancel });
    },
    [agents, projects, refresh, replay],
  );

  const stopReplay = () => {
    replay?.cancel();
    replaying.current = false;
    setReplay(null);
    setOffice(fromSnapshot({ agents, runs, projects, usage, deployments }));
  };

  const finished = runs.filter((r) => r.stage === 'done');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-lg font-semibold">Office</h1>
        {replay ? (
          <span className="flex items-center gap-2 text-sm">
            <Badge tone="gate">Replaying at 10×</Badge>
            <Button size="sm" variant="secondary" onClick={stopReplay}>
              Back to live
            </Button>
          </span>
        ) : (
          finished.length > 0 && (
            <select
              aria-label="Replay a finished run"
              className="h-8 rounded-md border border-line bg-panel px-2 text-sm"
              value=""
              onChange={(e) => {
                if (e.target.value) void startReplay(e.target.value);
              }}
            >
              <option value="">Replay a run…</option>
              {finished.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          )
        )}
        <Button
          size="sm"
          variant="secondary"
          aria-pressed={sound}
          title="Chime when a gate is ready"
          onClick={() => {
            setSound(!sound);
            save(SOUND_KEY, sound ? 'off' : 'on');
          }}
        >
          {sound ? <Volume2 size={14} aria-hidden /> : <VolumeX size={14} aria-hidden />}
          <span className="sr-only sm:not-sr-only">Sound</span>
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-pressed={view === 'list'}
          onClick={() => {
            const next = view === 'list' ? 'office' : 'list';
            setView(next);
            save(VIEW_KEY, next);
          }}
        >
          <LayoutList size={14} aria-hidden />
          {view === 'list' ? 'Office view' : 'List view'}
        </Button>
      </div>
      {view === 'office' ? (
        <OfficeCanvas
          office={office}
          selected={selected}
          follow={follow}
          onFollow={setFollow}
          onSelect={setSelected}
          onAgentGone={(id) => {
            setOffice((s) => removeAgent(s, id));
          }}
        />
      ) : (
        <OfficeBoard office={office} runs={runs} />
      )}
      {selected && view === 'office' && (
        <SidePanel
          selection={selected}
          office={office}
          runs={runs}
          onClose={() => {
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}

function OfficeCanvas({
  office,
  selected,
  follow,
  onFollow,
  onSelect,
  onAgentGone,
}: {
  office: OfficeState;
  selected: OfficeSelection | null;
  follow: string;
  onFollow: (id: string) => void;
  onSelect: (s: OfficeSelection) => void;
  onAgentGone: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<OfficeRenderer | null>(null);
  const [ready, setReady] = useState(false);
  const callbacks = useRef({ onSelect, onAgentGone });
  callbacks.current = { onSelect, onAgentGone };
  const latest = useRef(office);
  latest.current = office;

  useEffect(() => {
    let disposed = false;
    let r: OfficeRenderer | null = null;
    const el = host.current;
    if (!el) return;
    void import('@pixel-atelier/office/renderer').then(async ({ OfficeRenderer }) => {
      const created = await OfficeRenderer.create(el, {
        onSelect: (s) => {
          callbacks.current.onSelect(s);
        },
        onAgentGone: (id) => {
          callbacks.current.onAgentGone(id);
        },
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      });
      if (disposed) {
        created.destroy();
        return;
      }
      r = created;
      renderer.current = created;
      created.update(latest.current);
      setReady(true);
    });
    return () => {
      disposed = true;
      r?.destroy();
      renderer.current = null;
    };
  }, []);

  useEffect(() => {
    renderer.current?.update(office);
  }, [office, ready]);
  useEffect(() => {
    renderer.current?.select(selected);
  }, [selected, ready]);
  useEffect(() => {
    renderer.current?.follow(follow || null);
  }, [follow, ready]);

  const agents = Object.values(office.agents);
  const busy = agents.filter((a) => a.status === 'working' || a.status === 'thinking');
  const gates = Object.values(office.folders).filter((f) => f.atGate);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select
          aria-label="Jump to a room"
          className="h-8 rounded-md border border-line bg-panel px-2"
          value=""
          onChange={(e) => {
            if (e.target.value) renderer.current?.focusZone(e.target.value as ZoneId);
          }}
        >
          <option value="">Jump to room…</option>
          {Object.values(ZONES).map((z) => (
            <option key={z.id} value={z.id}>
              {z.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Follow an agent"
          className="h-8 rounded-md border border-line bg-panel px-2"
          value={follow}
          onChange={(e) => {
            onFollow(e.target.value);
          }}
        >
          <option value="">Follow nobody</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              Follow {ROLE_LABEL[a.role]}
              {a.temp ? ` (${a.id})` : ''}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onFollow('');
            renderer.current?.fit();
          }}
        >
          <Maximize size={14} aria-hidden /> Fit
        </Button>
        <span className="ml-auto text-xs text-fg-muted">
          Drag to pan · scroll to zoom · click people and folders
        </span>
      </div>
      <div
        ref={host}
        className="relative aspect-[352/288] max-h-[80vh] min-h-[320px] w-full overflow-hidden rounded-lg border border-line bg-[#2b2a33]"
        data-testid="office-canvas"
      >
        {!ready && (
          <p className="absolute inset-0 grid place-items-center text-sm text-fg-muted">
            Opening the office…
          </p>
        )}
      </div>
      {/* What the canvas shows, for screen readers. */}
      <p className="sr-only" aria-live="polite">
        {busy.length
          ? `${busy.map((a) => ROLE_LABEL[a.role]).join(', ')} working.`
          : 'Nobody is working.'}{' '}
        {gates.length ? `${String(gates.length)} item(s) waiting for your approval.` : ''}
        {office.usage.limitHit ? ' The team is on break until the usage window resets.' : ''}
      </p>
    </div>
  );
}

function SidePanel({
  selection,
  office,
  runs,
  onClose,
}: {
  selection: OfficeSelection;
  office: OfficeState;
  runs: RunDto[];
  onClose: () => void;
}) {
  const runById = useMemo(() => new Map(runs.map((r) => [r.id, r])), [runs]);
  let title: string;
  let body: React.ReactNode;
  if (selection.kind === 'agent') {
    const a = office.agents[selection.id];
    const run = a?.runId ? runById.get(a.runId) : undefined;
    title = a ? `${ROLE_LABEL[a.role]}${a.temp ? ' (temp)' : ''}` : 'Agent';
    body = a ? (
      <div className="space-y-3 text-sm">
        <p>
          <Badge tone={a.status === 'stuck' ? 'bad' : a.status === 'idle' ? 'neutral' : 'active'}>
            {a.status.replace('_', ' ')}
          </Badge>{' '}
          {a.task}
        </p>
        {run && (
          <p>
            Working on{' '}
            <Link className="text-accent hover:underline" href={`/runs/${run.id}`}>
              {run.title}
            </Link>{' '}
            ({STAGE_LABEL[run.stage]})
          </p>
        )}
        <pre className="max-h-48 overflow-auto rounded bg-[#0b1d13] p-2 font-mono text-xs text-[#8ce99a]">
          {a.monitor.length ? a.monitor.join('\n') : 'No recent activity.'}
        </pre>
      </div>
    ) : (
      <p className="text-sm text-fg-muted">This agent has left.</p>
    );
  } else if (selection.kind === 'folder') {
    const run = runById.get(selection.runId);
    title = run?.title ?? 'Job';
    body = run ? (
      <div className="space-y-2 text-sm">
        <p>
          <Badge tone={stageTone(run.stage)}>{STAGE_LABEL[run.stage]}</Badge>
          {run.pausedReason && <span className="ml-2 text-warn">{run.pausedReason}</span>}
        </p>
        <Link className="text-accent hover:underline" href={`/runs/${run.id}`}>
          {isGate(run.stage) ? 'Review it now' : 'Open the run'}
        </Link>
      </div>
    ) : null;
  } else {
    const waiting = runs.filter((r) => isGate(r.stage));
    title = 'Your desk';
    body =
      waiting.length === 0 ? (
        <p className="text-sm text-fg-muted">Nothing waiting for you.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {waiting.map((r) => (
            <li key={r.id}>
              <Link className="text-accent hover:underline" href={`/runs/${r.id}`}>
                {r.title}
              </Link>{' '}
              · {STAGE_LABEL[r.stage]}
            </li>
          ))}
        </ul>
      );
  }
  return (
    <Card data-testid="office-panel">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <Button size="sm" variant="ghost" onClick={onClose} aria-label="Close panel">
          Close
        </Button>
      </CardHeader>
      <div className="p-4">{body}</div>
    </Card>
  );
}

/** The plain 2D fallback (office-view.md §8.6): a kanban of runs by stage plus the team. */
function OfficeBoard({ office, runs }: { office: OfficeState; runs: RunDto[] }) {
  const columns = PIPELINE.filter((s) => s !== 'done');
  const active = runs.filter((r) => r.stage !== 'done' && r.stage !== 'failed');
  const where = (r: RunDto) => (r.stage === 'paused' ? (r.resumeStage ?? 'queued') : r.stage);
  return (
    <div className="space-y-4" data-testid="office-board">
      <div className="grid gap-2 overflow-x-auto pb-2 [grid-template-columns:repeat(9,minmax(130px,1fr))]">
        {columns.map((s) => (
          <div
            key={s}
            className={cn('rounded-lg border border-line bg-panel', isGate(s) && 'border-gate/50')}
          >
            <div className="border-b border-line px-2 py-1.5 text-xs font-semibold">
              {STAGE_LABEL[s]}
            </div>
            <ul className="space-y-1 p-2">
              {active
                .filter((r) => where(r) === s)
                .map((r) => (
                  <li key={r.id}>
                    <Link
                      href={`/runs/${r.id}`}
                      className="block rounded-md border border-line px-2 py-1 text-xs hover:bg-muted"
                    >
                      {r.title}
                      {r.stage === 'paused' && <span className="ml-1 text-warn">(paused)</span>}
                    </Link>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Team</CardTitle>
          {office.usage.limitHit && <Badge tone="warn">On break</Badge>}
        </CardHeader>
        {Object.values(office.agents).length === 0 ? (
          <Empty>No one is in yet.</Empty>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {Object.values(office.agents).map((a) => (
              <li key={a.id} className="flex gap-3 px-4 py-2">
                <span className="w-28 font-medium">
                  {ROLE_LABEL[a.role]}
                  {a.temp ? ' (temp)' : ''}
                </span>
                <span className="w-20 text-xs text-fg-muted">{a.status.replace('_', ' ')}</span>
                <span className="flex-1 truncate text-xs">{a.monitor.at(-1) ?? a.task ?? ''}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

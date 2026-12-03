'use client';

import type { FactoryEvent, RunDto } from '@pixel-atelier/events';
import {
  ROLE_LABEL,
  ZONE_IDS,
  ZONE_LABEL,
  applyEvent,
  countdown,
  emptyOffice,
  fromSnapshot,
  overrideFrom,
  playReplay,
  removeAgent,
  replaySchedule,
  type OfficeAgent,
  type OfficeState,
  type ZoneId,
} from '@pixel-atelier/office';
import type { OfficeRenderer, OfficeSelection } from '@pixel-atelier/office/renderer';
import {
  AppWindow,
  Bell,
  CircleHelp,
  ExternalLink,
  FolderKanban,
  LayoutList,
  ListChecks,
  Maximize,
  MessageSquareText,
  Plus,
  Settings as SettingsIcon,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { describeEvent } from '@/lib/describe';
import { STAGE_LABEL, formatCost, isGate, stageTone } from '@/lib/stages';

import { Deployments, Inbox, NewRunForm, Projects, RunList } from './dashboard';
import { useFactory } from './factory-context';
import { OpenRunProvider, RunLink } from './run-link';
import { Settings } from './settings';
import { RunView } from './run-view';
import { Badge, Button, Card, CardHeader, CardTitle, Empty } from './ui';

const SOUND_KEY = 'pa.office.sound';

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

/** Panels that open above the bottom bar. Each has a one-key shortcut. */
const PANELS = {
  new: { key: 'n', label: 'New run', icon: Plus },
  runs: { key: 'r', label: 'Runs', icon: ListChecks },
  inbox: { key: 'i', label: 'Inbox', icon: Bell },
  apps: { key: 'a', label: 'Apps', icon: AppWindow },
  projects: { key: 'p', label: 'Projects', icon: FolderKanban },
  team: { key: 't', label: 'Team', icon: Users },
  settings: { key: 's', label: 'Settings', icon: SettingsIcon },
  log: { key: 'g', label: 'Log', icon: MessageSquareText },
  help: { key: '?', label: 'Help', icon: CircleHelp },
} as const;
type PanelId = keyof typeof PANELS;
const isPanel = (v: string | null): v is PanelId => v !== null && v in PANELS;

/**
 * Panel and run drawer live in the URL (`?panel=inbox`, `?run=ID`) so the header bell,
 * links and the back button all work. Next.js keeps `useSearchParams` in sync with
 * `history.pushState`, so there is no navigation.
 */
function setParams(patch: Record<string, string | null>): void {
  const q = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) q.delete(k);
    else q.set(k, v);
  }
  const s = q.toString();
  window.history.pushState(null, '', s ? `?${s}` : window.location.pathname);
}

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** The home page: the pixel office, with every factory feature in the bottom bar. */
export function OfficeView() {
  const factory = useFactory();
  const params = useSearchParams();
  const panelParam = params.get('panel');
  const panel = isPanel(panelParam) ? panelParam : null;
  const openRunId = params.get('run');

  const [office, setOffice] = useState<OfficeState>(emptyOffice);
  const [sound, setSound] = useState(false);
  const [selected, setSelected] = useState<OfficeSelection | null>(null);
  const [follow, setFollow] = useState<string>('');
  const [replay, setReplay] = useState<{ runId: string; cancel: () => void } | null>(null);
  const replaying = useRef(false);
  const lastArrivals = useRef(0);
  const renderer = useRef<OfficeRenderer | null>(null);

  useEffect(() => {
    setSound(load(SOUND_KEY) === 'on');
  }, []);

  const { projects, agents, runs, usage, deployments, subscribe, refresh } = factory;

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

  const openRun = useCallback((id: string) => {
    setParams({ run: id, panel: null });
  }, []);
  const togglePanel = useCallback(
    (p: PanelId) => {
      setParams({ panel: panel === p ? null : p });
    },
    [panel],
  );
  const toggleSound = useCallback(() => {
    setSound((s) => {
      save(SOUND_KEY, s ? 'off' : 'on');
      return !s;
    });
  }, []);
  const fit = useCallback(() => {
    setFollow('');
    renderer.current?.fit();
  }, []);

  // One-key shortcuts, as in a game HUD. Ignored while typing or with modifiers.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === 'Escape') {
        if (openRunId) setParams({ run: null });
        else if (panel) setParams({ panel: null });
        else setSelected(null);
        return;
      }
      if (openRunId) return;
      const hit = Object.entries(PANELS).find(([, v]) => v.key === e.key.toLowerCase());
      if (hit) {
        e.preventDefault();
        togglePanel(hit[0] as PanelId);
      } else if (e.key === 'm') toggleSound();
      else if (e.key === 'f') fit();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [openRunId, panel, togglePanel, toggleSound, fit]);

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

  return (
    <OpenRunProvider value={openRun}>
      <div className="flex h-dvh flex-col bg-[#1d1c24]">
        <div className="relative min-h-0 flex-1">
          <OfficeCanvas
            office={office}
            selected={selected}
            follow={follow}
            handle={renderer}
            onSelect={setSelected}
            onAgentGone={(id) => {
              setOffice((s) => removeAgent(s, id));
            }}
          />
          <Toolbar
            office={office}
            runs={runs}
            follow={follow}
            onFollow={setFollow}
            onZone={(z) => renderer.current?.focusZone(z)}
            onFit={fit}
            replaying={replay !== null}
            onReplay={(id) => void startReplay(id)}
            onStopReplay={stopReplay}
          />
          {factory.error && Object.keys(office.agents).length === 0 && (
            <p
              role="status"
              className="absolute top-12 left-1/2 z-10 -translate-x-1/2 rounded bg-[#2b2a35]/95 px-3 py-1.5 font-mono text-xs text-[#ffd43b] shadow-lg"
            >
              The orchestrator isn&apos;t reachable, so the team is out. Retrying…
            </p>
          )}
          {selected && (
            <SidePanel
              selection={selected}
              office={office}
              runs={runs}
              onClose={() => {
                setSelected(null);
              }}
            />
          )}
          {panel && (
            <div
              className="absolute right-2 bottom-2 z-10 max-h-[calc(100%-1rem)] w-[min(28rem,calc(100%-1rem))] overflow-y-auto rounded-lg shadow-2xl"
              data-testid={`panel-${panel}`}
            >
              <PanelBody
                panel={panel}
                office={office}
                projectId={params.get('project')}
                onNewRun={(id) => {
                  setParams({ panel: 'new', project: id });
                }}
                onFollow={(id) => {
                  setFollow(id);
                  setSelected({ kind: 'agent', id });
                }}
              />
            </div>
          )}
        </div>
        <BottomBar
          office={office}
          panel={panel}
          sound={sound}
          onPanel={togglePanel}
          onSound={toggleSound}
        />
        {openRunId && (
          <RunDrawer
            id={openRunId}
            onClose={() => {
              setParams({ run: null });
            }}
          />
        )}
      </div>
    </OpenRunProvider>
  );
}

function OfficeCanvas({
  office,
  selected,
  follow,
  handle,
  onSelect,
  onAgentGone,
}: {
  office: OfficeState;
  selected: OfficeSelection | null;
  follow: string;
  handle: React.RefObject<OfficeRenderer | null>;
  onSelect: (s: OfficeSelection) => void;
  onAgentGone: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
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
        // `?weather=storm&hour=21` shows a given sky (for demos and checking the look).
        sky: overrideFrom(window.location.search),
      });
      if (disposed) {
        created.destroy();
        return;
      }
      r = created;
      handle.current = created;
      created.update(latest.current);
      setReady(true);
    });
    return () => {
      disposed = true;
      r?.destroy();
      handle.current = null;
    };
  }, [handle]);

  useEffect(() => {
    handle.current?.update(office);
  }, [office, ready, handle]);
  useEffect(() => {
    handle.current?.select(selected);
  }, [selected, ready, handle]);
  useEffect(() => {
    handle.current?.follow(follow || null);
  }, [follow, ready, handle]);

  const agents = Object.values(office.agents);
  const busy = agents.filter((a) => a.status === 'working' || a.status === 'thinking');
  const gates = Object.values(office.folders).filter((f) => f.atGate);

  return (
    <>
      <div
        ref={host}
        className="absolute inset-0 overflow-hidden bg-[#2b2a33]"
        data-testid="office-canvas"
      >
        {!ready && (
          <p className="absolute inset-0 grid place-items-center font-mono text-sm text-[#a9a6b8]">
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
    </>
  );
}

const HUD_SELECT =
  'h-7 max-w-40 rounded border border-black/60 bg-[#1d1c24]/90 px-1.5 font-mono text-xs text-[#e9e6dc]';

/** Camera and replay controls, floating over the top-left of the floor. */
function Toolbar({
  office,
  runs,
  follow,
  onFollow,
  onZone,
  onFit,
  replaying,
  onReplay,
  onStopReplay,
}: {
  office: OfficeState;
  runs: RunDto[];
  follow: string;
  onFollow: (id: string) => void;
  onZone: (z: ZoneId) => void;
  onFit: () => void;
  replaying: boolean;
  onReplay: (runId: string) => void;
  onStopReplay: () => void;
}) {
  const finished = runs.filter((r) => r.stage === 'done');
  return (
    <div className="pointer-events-none absolute top-2 left-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1.5">
      <select
        aria-label="Jump to a room"
        className={cn(HUD_SELECT, 'pointer-events-auto')}
        value=""
        onChange={(e) => {
          if (e.target.value) onZone(e.target.value as ZoneId);
        }}
      >
        <option value="">Jump to room…</option>
        {ZONE_IDS.map((id) => (
          <option key={id} value={id}>
            {ZONE_LABEL[id]}
          </option>
        ))}
      </select>
      <select
        aria-label="Follow an agent"
        className={cn(HUD_SELECT, 'pointer-events-auto')}
        value={follow}
        onChange={(e) => {
          onFollow(e.target.value);
        }}
      >
        <option value="">Follow nobody</option>
        {Object.values(office.agents).map((a) => (
          <option key={a.id} value={a.id}>
            Follow {agentName(a)}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={cn(HUD_SELECT, 'pointer-events-auto inline-flex items-center gap-1')}
        onClick={onFit}
        title="Fit the office (F)"
      >
        <Maximize size={12} aria-hidden /> Fit
      </button>
      {replaying ? (
        <span className="pointer-events-auto flex items-center gap-1.5">
          <Badge tone="gate">Replaying at 10×</Badge>
          <button type="button" className={HUD_SELECT} onClick={onStopReplay}>
            Back to live
          </button>
        </span>
      ) : (
        finished.length > 0 && (
          <select
            aria-label="Replay a finished run"
            className={cn(HUD_SELECT, 'pointer-events-auto')}
            value=""
            onChange={(e) => {
              if (e.target.value) onReplay(e.target.value);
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
    </div>
  );
}

function agentName(a: OfficeAgent): string {
  return `${ROLE_LABEL[a.role]}${a.temp ? ` (${a.id})` : ''}`;
}

/** The status bar along the bottom, in the office's pixel style. */
function BottomBar({
  office,
  panel,
  sound,
  onPanel,
  onSound,
}: {
  office: OfficeState;
  panel: PanelId | null;
  sound: boolean;
  onPanel: (p: PanelId) => void;
  onSound: () => void;
}) {
  const { runs, usage, notifications, recent, stream, error } = useFactory();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => {
      clearInterval(t);
    };
  }, []);

  const agents = Object.values(office.agents);
  const working = agents.filter((a) => a.status === 'working' || a.status === 'thinking').length;
  const idle = agents.filter((a) => a.status === 'idle').length;
  const gates = runs.filter((r) => isGate(r.stage));
  const unread = notifications.filter((n) => !n.read).length;
  const active = runs.filter((r) => r.stage !== 'done' && r.stage !== 'failed').length;
  const apps = office.shipped.length;
  const latest = useMemo(() => {
    for (let i = recent.length - 1; i >= 0; i--) {
      const e = recent[i];
      const text = e ? describeEvent(e) : null;
      if (e && text) return { e, text };
    }
    return null;
  }, [recent]);
  const breakLeft = office.usage.limitHit ? countdown(office.usage.resetsAt, now) : null;

  const badge: Partial<Record<PanelId, number>> = { runs: active, inbox: unread, apps };

  return (
    <footer
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t-2 border-black bg-[#24232c] px-2 py-1.5 font-mono text-xs text-[#e9e6dc] sm:flex-nowrap"
      data-testid="office-bar"
    >
      <div className="flex shrink-0 items-center gap-2.5" aria-label="Factory status">
        <span title={error ?? `Live updates: ${stream}`} className="inline-flex items-center gap-1">
          <span
            className={cn(
              'size-2',
              error ? 'bg-[#ff6b6b]' : stream === 'open' ? 'bg-[#69db7c]' : 'bg-[#ffd43b]',
            )}
          />
          <span className="hidden md:inline">
            {error ? 'OFFLINE' : stream === 'open' ? 'LIVE' : stream.toUpperCase()}
          </span>
        </span>
        <Stat label="WORK" value={working} tone="text-[#69db7c]" />
        <Stat label="IDLE" value={idle} tone="text-[#a9a6b8]" />
        <button
          type="button"
          className={cn('hover:underline', gates.length ? 'animate-pulse' : 'opacity-60')}
          onClick={() => {
            const first = gates[0];
            if (first) setParams({ run: first.id, panel: null });
          }}
          disabled={gates.length === 0}
          title="Waiting for your approval"
        >
          <Stat label="GATE" value={gates.length} tone="text-[#ffc078]" />
        </button>
        <span className="hidden lg:inline">
          <Stat label="Q" value={usage?.queueLength ?? 0} tone="text-[#74c0fc]" />
        </span>
        {breakLeft ? (
          <span className="bg-[#ffd43b] px-1 text-black">BREAK {breakLeft}</span>
        ) : (
          office.usage.usedPercent !== null && (
            <span className="hidden sm:inline">
              USE <b className="text-[#ffd43b]">{office.usage.usedPercent}%</b>
            </span>
          )
        )}
        {usage && (
          <span className="hidden text-[#a9a6b8] lg:inline">{formatCost(usage.totalCostUsd)}</span>
        )}
      </div>
      <button
        type="button"
        className="order-last min-w-0 basis-full truncate text-left text-[#c9c6d6] hover:text-white sm:order-none sm:basis-auto sm:flex-1"
        onClick={() => {
          onPanel('log');
        }}
        title="Open the message log (G)"
        data-testid="office-ticker"
      >
        {latest ? (
          <>
            <span className="text-[#8a879a]">
              {new Date(latest.e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>{' '}
            {latest.text}
          </>
        ) : (
          <span className="text-[#8a879a]">The office is quiet.</span>
        )}
      </button>
      <nav className="ml-auto flex shrink-0 items-center gap-0.5" aria-label="Office menu">
        {(Object.keys(PANELS) as PanelId[]).map((id) => {
          const { key, label, icon: Icon } = PANELS[id];
          const n = badge[id] ?? 0;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                onPanel(id);
              }}
              aria-pressed={panel === id}
              aria-label={n ? `${label}, ${String(n)}` : label}
              title={`${label} (${key.toUpperCase()})`}
              className={cn(
                'relative inline-flex h-7 items-center gap-1 rounded px-1.5 hover:bg-white/10',
                panel === id && 'bg-white/15 text-white',
                id === 'new' && 'bg-[#3b5bdb] text-white hover:bg-[#4c6ef5]',
              )}
            >
              <Icon size={13} aria-hidden />
              <span className="hidden xl:inline">{label}</span>
              <kbd className="hidden text-[10px] text-[#8a879a] xl:inline">{key.toUpperCase()}</kbd>
              {n > 0 && (
                <span
                  className={cn(
                    'absolute -top-1 -right-1 min-w-3.5 px-0.5 text-center text-[9px] leading-3.5 font-bold text-black',
                    id === 'inbox' ? 'bg-[#ff8787]' : 'bg-[#ffd43b]',
                  )}
                >
                  {n}
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onSound}
          aria-pressed={sound}
          aria-label="Sound"
          title="Chime when a gate is ready (M)"
          className="inline-flex h-7 items-center rounded px-1.5 hover:bg-white/10"
        >
          {sound ? <Volume2 size={13} aria-hidden /> : <VolumeX size={13} aria-hidden />}
        </button>
        <Link
          href="/dashboard"
          aria-label="List view"
          title="List view: every run, the pipeline board and the team as plain lists"
          className="inline-flex h-7 items-center gap-1 rounded px-1.5 hover:bg-white/10"
        >
          <LayoutList size={13} aria-hidden />
          <span className="hidden xl:inline">List</span>
        </Link>
      </nav>
    </footer>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <span>
      {label} <b className={tone}>{value}</b>
    </span>
  );
}

function PanelBody({
  panel,
  office,
  projectId,
  onNewRun,
  onFollow,
}: {
  panel: PanelId;
  office: OfficeState;
  /** The project to change, when the New run panel was opened from Projects. */
  projectId: string | null;
  onNewRun: (projectId: string) => void;
  onFollow: (id: string) => void;
}) {
  switch (panel) {
    case 'new':
      return <NewRunForm key={projectId ?? ''} projectId={projectId} />;
    case 'projects':
      return <Projects onNewRun={onNewRun} />;
    case 'runs':
      return <RunList />;
    case 'inbox':
      return <Inbox />;
    case 'apps':
      return <Deployments />;
    case 'team':
      return <TeamPanel office={office} onFollow={onFollow} />;
    case 'log':
      return <LogPanel />;
    case 'settings':
      return <Settings />;
    case 'help':
      return <HelpPanel />;
  }
}

function TeamPanel({ office, onFollow }: { office: OfficeState; onFollow: (id: string) => void }) {
  const agents = Object.values(office.agents);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Team</CardTitle>
        {office.usage.limitHit && <Badge tone="warn">On break</Badge>}
      </CardHeader>
      {agents.length === 0 ? (
        <Empty>No one is in yet.</Empty>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {agents.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                className="flex w-full gap-3 px-4 py-2 text-left hover:bg-muted/60"
                onClick={() => {
                  onFollow(a.id);
                }}
                title="Follow on the floor"
              >
                <span className="w-32 shrink-0 font-medium">{agentName(a)}</span>
                <span className="w-16 shrink-0 text-xs text-fg-muted">
                  {a.status.replace('_', ' ')}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs">
                  {a.monitor.at(-1) ?? a.task ?? ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Everything the team said, newest first, like a chat log. */
function LogPanel() {
  const { recent } = useFactory();
  const lines = recent
    .map((e) => ({ e, text: describeEvent(e) }))
    .filter((x): x is { e: FactoryEvent; text: string } => x.text !== null)
    .slice(-100)
    .reverse();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Messages</CardTitle>
      </CardHeader>
      {lines.length === 0 ? (
        <Empty>Nothing yet. Start a run and the team will chat here.</Empty>
      ) : (
        <ol className="space-y-1 px-4 py-3 font-mono text-xs" data-testid="office-log">
          {lines.map(({ e, text }) => (
            <li key={e.id} className="flex gap-2">
              <time className="shrink-0 text-fg-muted tabular-nums" dateTime={e.ts}>
                {new Date(e.ts).toLocaleTimeString()}
              </time>
              {e.runId ? (
                <RunLink id={e.runId} className="min-w-0 break-words hover:underline">
                  {text}
                </RunLink>
              ) : (
                <span className="min-w-0 break-words">{text}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function HelpPanel() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>How the office works</CardTitle>
      </CardHeader>
      <div className="space-y-3 p-4 text-sm">
        <p>
          Each person is an agent. They type at their desk while a job is in their room. With
          nothing to do they doze, or wander off for coffee, a chat at the water cooler or a sit in
          the lounge, and hurry back when work arrives. Folders are jobs: one on your desk at the
          bottom is waiting for your approval.
        </p>
        <ul className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs">
          {Object.values(PANELS).map((p) => (
            <li key={p.key} className="contents">
              <kbd className="text-fg-muted">{p.key.toUpperCase()}</kbd>
              <span>{p.label}</span>
            </li>
          ))}
          <li className="contents">
            <kbd className="text-fg-muted">M</kbd>
            <span>Sound on or off</span>
          </li>
          <li className="contents">
            <kbd className="text-fg-muted">F</kbd>
            <span>Fit the office to the screen</span>
          </li>
          <li className="contents">
            <kbd className="text-fg-muted">Esc</kbd>
            <span>Close the panel or run</span>
          </li>
        </ul>
        <p className="text-xs text-fg-muted">
          Drag to pan, scroll to zoom, click people and folders. Prefer plain lists?{' '}
          <Link href="/dashboard" className="text-accent hover:underline">
            Open the list view
          </Link>
          .
        </p>
      </div>
    </Card>
  );
}

/** A run, opened over the office so the floor keeps going behind it. */
function RunDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-30 flex justify-end">
      <button
        type="button"
        aria-label="Close run"
        className="hidden flex-1 bg-black/40 sm:block"
        onClick={onClose}
        tabIndex={-1}
      />
      <section
        className="flex w-full max-w-3xl flex-col border-l border-line bg-bg shadow-2xl"
        aria-label="Run"
        data-testid="run-drawer"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2">
          <Link
            href={`/runs/${id}`}
            className="inline-flex items-center gap-1 text-xs text-fg-muted hover:underline"
          >
            <ExternalLink size={12} aria-hidden /> Open as a page
          </Link>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={onClose}>
            <X size={14} aria-hidden /> Close
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <RunView id={id} />
        </div>
      </section>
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
            <RunLink id={run.id} className="text-accent hover:underline">
              {run.title}
            </RunLink>{' '}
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
        <RunLink id={run.id} className="text-accent hover:underline">
          {isGate(run.stage) ? 'Review it now' : 'Open the run'}
        </RunLink>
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
              <RunLink id={r.id} className="text-accent hover:underline">
                {r.title}
              </RunLink>{' '}
              · {STAGE_LABEL[r.stage]}
            </li>
          ))}
        </ul>
      );
  }
  return (
    <Card
      className="absolute top-11 right-2 z-10 w-[min(22rem,calc(100%-1rem))] shadow-2xl"
      data-testid="office-panel"
    >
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

import type {
  AgentDto,
  AgentRole,
  AgentStatus,
  DeploymentDto,
  FactoryEvent,
  ProjectDto,
  RunDto,
  Stage,
  UsageDto,
} from '@pixel-atelier/events';

import { zoneOfStage, type ZoneId } from './layout.js';

/**
 * Everything the office shows, derived only from API snapshots and the event stream (FR-022).
 * Pure functions, so the office can be tested and replayed from recorded events.
 */
export type OfficeAgent = {
  id: string;
  role: AgentRole;
  temp: boolean;
  status: AgentStatus;
  task: string | null;
  runId: string | null;
  /** Speech bubble text and when it was set (ms). */
  bubble: string | null;
  bubbleAt: number;
  /** Last lines shown on the desk monitor. */
  monitor: string[];
  /** The tool in use (Edit, Bash, Read…), which colours the monitor glow. */
  tool: string | null;
  /** Where the agent is headed: its desk, the break room, or out the door. */
  location: 'desk' | 'break' | 'leaving';
};

export type OfficeFolder = {
  runId: string;
  title: string;
  color: string;
  stage: Stage;
  zone: ZoneId;
  /** At an approval gate: glowing on the owner's desk. */
  atGate: boolean;
  paused: boolean;
};

export type OfficeState = {
  agents: Record<string, OfficeAgent>;
  folders: Record<string, OfficeFolder>;
  projectColors: Record<string, string>;
  usage: {
    limitHit: boolean;
    resetsAt: string | null;
    queueLength: number;
    activeRuns: number;
    concurrency: number;
    usedPercent: number | null;
  };
  /** QA lab lamp: the latest CI/test outcome. */
  ciLamp: 'green' | 'red' | null;
  /** Shipped apps for the wall of fame. */
  shipped: { runId: string; title: string; url: string }[];
  /** Recent celebrations (deploys), for confetti. */
  celebrations: { runId: string; at: number }[];
  /** Gate folders that arrived since the last check, for a chime. */
  gateArrivals: number;
};

export type OfficeSnapshot = {
  agents: AgentDto[];
  runs: RunDto[];
  projects: ProjectDto[];
  usage: UsageDto | null;
  deployments: DeploymentDto[];
};

const MONITOR_LINES = 4;
/** Bubbles disappear after this long without new activity. */
export const BUBBLE_MS = 8000;

/** Runs waiting for the owner: a gate, or the PM's questions (FR-033). */
const GATE_STAGES = new Set<Stage>(['questions', 'gate_spec', 'gate_design', 'gate_release']);

/** A stable colour for a project without one (e.g. created after the snapshot). */
export function colorFor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${String(h % 360)} 65% 50%)`;
}

function folderOf(run: RunDto, color: string): OfficeFolder {
  return {
    runId: run.id,
    title: run.title,
    color,
    stage: run.stage,
    zone: zoneOfStage(run.stage, run.resumeStage),
    atGate: GATE_STAGES.has(run.stage),
    paused: run.stage === 'paused',
  };
}

/**
 * Build the office from API snapshots. Pass the previous state to keep what the API doesn't
 * know (bubbles, monitors, lamps, celebrations).
 */
export function fromSnapshot(s: OfficeSnapshot, prev?: OfficeState): OfficeState {
  const projectColors = Object.fromEntries(s.projects.map((p) => [p.id, p.color]));
  const agents: Record<string, OfficeAgent> = {};
  for (const a of s.agents) {
    const old = prev?.agents[a.id];
    agents[a.id] = {
      id: a.id,
      role: a.role,
      temp: a.temp,
      status: a.status,
      task: a.task,
      runId: a.runId,
      bubble: old?.bubble ?? null,
      bubbleAt: old?.bubbleAt ?? 0,
      monitor: old?.monitor ?? [],
      tool: old?.tool ?? null,
      location: a.status === 'on_break' ? 'break' : 'desk',
    };
  }
  // Temp hires the API no longer lists are on their way out.
  for (const old of Object.values(prev?.agents ?? {})) {
    if (old.temp && !(old.id in agents) && old.location !== 'leaving') {
      agents[old.id] = { ...old, location: 'leaving', bubble: null };
    }
  }
  const folders: Record<string, OfficeFolder> = {};
  for (const r of s.runs) {
    if (r.stage === 'failed') continue;
    if (r.stage === 'done') continue;
    folders[r.id] = folderOf(r, projectColors[r.projectId] ?? colorFor(r.projectId));
  }
  const titles = new Map(s.runs.map((r) => [r.id, r.title]));
  return {
    agents,
    folders,
    projectColors,
    usage: {
      limitHit: s.usage?.limitHit ?? false,
      resetsAt: s.usage?.resetsAt ?? null,
      queueLength: s.usage?.queueLength ?? 0,
      activeRuns: s.usage?.activeRuns ?? 0,
      concurrency: s.usage?.concurrency ?? 1,
      usedPercent: prev?.usage.usedPercent ?? null,
    },
    ciLamp: prev?.ciLamp ?? null,
    shipped: s.deployments
      .filter((d) => d.status === 'running')
      .map((d) => ({ runId: d.runId, title: titles.get(d.runId) ?? 'App', url: d.url })),
    celebrations: prev?.celebrations ?? [],
    gateArrivals: prev?.gateArrivals ?? 0,
  };
}

export function emptyOffice(): OfficeState {
  return fromSnapshot({ agents: [], runs: [], projects: [], usage: null, deployments: [] });
}

function withAgent(
  state: OfficeState,
  id: string | undefined,
  fn: (a: OfficeAgent) => OfficeAgent,
): OfficeState {
  if (!id) return state;
  const a = state.agents[id] ?? newAgent(id);
  if (!a) return state;
  return { ...state, agents: { ...state.agents, [id]: fn(a) } };
}

/** An agent first seen in an event: a temp hire like "temp-engineer-1" or a core role. */
function newAgent(id: string): OfficeAgent | null {
  const m = /^(temp-)?([a-z]+)/.exec(id);
  const role = m?.[2] as AgentRole | undefined;
  if (!role || !['pm', 'architect', 'engineer', 'qa', 'reviewer', 'devops'].includes(role)) {
    return null;
  }
  return {
    id,
    role,
    temp: Boolean(m?.[1]),
    status: 'idle',
    task: null,
    runId: null,
    bubble: null,
    bubbleAt: 0,
    monitor: [],
    tool: null,
    location: 'desk',
  };
}

function pushMonitor(lines: string[], text: string): string[] {
  const add = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.slice(0, 60));
  return [...lines, ...add].slice(-MONITOR_LINES);
}

function withFolder(
  state: OfficeState,
  runId: string | undefined,
  fn: (f: OfficeFolder) => OfficeFolder | null,
): OfficeState {
  if (!runId) return state;
  const f = state.folders[runId];
  if (!f) return state;
  const next = fn(f);
  const folders = next
    ? { ...state.folders, [runId]: next }
    : Object.fromEntries(Object.entries(state.folders).filter(([id]) => id !== runId));
  return { ...state, folders };
}

/** Apply one live event. `now` is when it was received (ms), for bubble timing. */
export function applyEvent(
  state: OfficeState,
  e: FactoryEvent,
  now = Date.parse(e.ts),
): OfficeState {
  switch (e.type) {
    case 'project.created':
    case 'project.deleted':
      // Project colours come with the next snapshot, which the web app reloads.
      return state;
    case 'run.created': {
      if (!e.runId) return state;
      const color =
        (e.projectId && state.projectColors[e.projectId]) || colorFor(e.projectId ?? e.runId);
      return {
        ...state,
        folders: {
          ...state.folders,
          [e.runId]: {
            runId: e.runId,
            title: e.data.title,
            color,
            stage: 'queued',
            zone: 'reception',
            atGate: false,
            paused: false,
          },
        },
      };
    }
    case 'run.stage_changed': {
      const { from, to } = e.data;
      return withFolder(state, e.runId, (f) => {
        if (to === 'done' || to === 'failed') return null;
        return {
          ...f,
          stage: to,
          zone: zoneOfStage(to, to === 'paused' ? from : null),
          atGate: GATE_STAGES.has(to),
          paused: to === 'paused',
        };
      });
    }
    case 'questions.asked':
    case 'gate.opened':
      return {
        ...withFolder(state, e.runId, (f) => ({ ...f, atGate: true, zone: 'owner' })),
        gateArrivals: state.gateArrivals + 1,
      };
    case 'questions.answered':
    case 'gate.decided':
      return withFolder(state, e.runId, (f) => ({ ...f, atGate: false }));
    case 'agent.status_changed':
      return withAgent(state, e.agentId, (a) => ({
        ...a,
        status: e.data.status,
        task: e.data.task ?? (e.data.status === 'idle' ? null : a.task),
        runId: e.data.status === 'idle' ? null : (e.runId ?? a.runId),
        location:
          e.data.status === 'on_break' ? 'break' : a.location === 'leaving' ? 'leaving' : 'desk',
        ...(e.data.status === 'idle' && { bubble: null, tool: null }),
      }));
    case 'agent.tool_used':
      return withAgent(state, e.agentId, (a) => ({
        ...a,
        bubble: e.data.summary,
        bubbleAt: now,
        tool: e.data.tool,
        monitor: pushMonitor(a.monitor, `> ${e.data.summary}`),
      }));
    case 'agent.output':
      return withAgent(state, e.agentId, (a) => ({
        ...a,
        monitor: pushMonitor(a.monitor, e.data.chunk),
      }));
    case 'agent.hired':
      return withAgent(state, e.agentId, (a) => ({ ...a, temp: true, location: 'desk' }));
    case 'agent.released':
      return withAgent(state, e.agentId, (a) => ({ ...a, location: 'leaving', bubble: null }));
    case 'tests.result':
      return { ...state, ciLamp: e.data.failed > 0 ? 'red' : 'green' };
    case 'ci.result':
      return { ...state, ciLamp: e.data.status === 'passed' ? 'green' : 'red' };
    case 'usage.limit_hit':
      return { ...state, usage: { ...state.usage, limitHit: true, resetsAt: e.data.resetsAt } };
    case 'usage.resumed':
      return { ...state, usage: { ...state.usage, limitHit: false, resetsAt: null } };
    case 'usage.snapshot':
      return {
        ...state,
        usage: {
          ...state.usage,
          usedPercent: e.data.usedPercent,
          queueLength: e.data.queueLength,
          ...(e.data.windowResetsAt && { resetsAt: e.data.windowResetsAt }),
        },
      };
    case 'deploy.succeeded': {
      const runId = e.runId ?? '';
      const title = state.folders[runId]?.title ?? 'App';
      return {
        ...state,
        shipped: [
          ...state.shipped.filter((s) => s.runId !== runId),
          { runId, title, url: e.data.url },
        ],
        celebrations: [...state.celebrations.slice(-4), { runId, at: now }],
      };
    }
    case 'run.usage_updated':
    case 'artifact.created':
    case 'notification.created':
    case 'preview.ready':
      return state;
  }
}

/** Drop agents that have finished walking out (called by the renderer when they reach the door). */
export function removeAgent(state: OfficeState, id: string): OfficeState {
  if (!(id in state.agents)) return state;
  return {
    ...state,
    agents: Object.fromEntries(Object.entries(state.agents).filter(([k]) => k !== id)),
  };
}

/** The bubble to show now, or null once it has gone stale. */
export function visibleBubble(a: OfficeAgent, now: number): string | null {
  if (!a.bubble) return null;
  if (a.status === 'idle' || a.status === 'on_break') return null;
  return now - a.bubbleAt < BUBBLE_MS ? a.bubble : null;
}

/** "1h 05m" until the usage window resets, or null. */
export function countdown(resetsAt: string | null, now: number): string | null {
  if (!resetsAt) return null;
  const ms = Date.parse(resetsAt) - now;
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return 'any moment';
  const m = Math.ceil(ms / 60_000);
  return m >= 60
    ? `${String(Math.floor(m / 60))}h ${String(m % 60).padStart(2, '0')}m`
    : `${String(m)}m`;
}

/** 0 at night, 1 at midday: drives the day/night lighting. */
export function daylight(date: Date): number {
  const h = date.getHours() + date.getMinutes() / 60;
  return Math.max(0, Math.min(1, Math.sin(((h - 6) / 12) * Math.PI)));
}

/** Monitor glow per kind of tool: editing blue, shell orange, reading cyan, web violet. */
export function toolGlow(tool: string | null): number {
  if (!tool) return 0x69db7c;
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return 0x4dabf7;
  if (/^(Bash|BashOutput|KillShell)$/.test(tool)) return 0xff922b;
  if (/^(Read|Grep|Glob|LS)$/.test(tool)) return 0x3bc9db;
  if (/^Web/.test(tool)) return 0xb197fc;
  return 0x69db7c;
}

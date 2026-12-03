'use client';

import type {
  AgentDto,
  DeploymentDto,
  FactoryEvent,
  NotificationDto,
  ProjectDto,
  RunDto,
  UsageDto,
} from '@pixel-atelier/events';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { api } from '@/lib/api';
import { useEventStream, type StreamState } from '@/lib/use-events';

type Listener = (e: FactoryEvent) => void;

export type FactoryState = {
  projects: ProjectDto[];
  runs: RunDto[];
  agents: AgentDto[];
  usage: UsageDto | null;
  notifications: NotificationDto[];
  deployments: DeploymentDto[];
  /** Most recent events, newest last (capped). */
  recent: FactoryEvent[];
  stream: StreamState;
  /** Last load error, e.g. the orchestrator is down. */
  error: string | null;
  refresh: () => Promise<void>;
  /** Listen to every live event (for pages with their own state). */
  subscribe: (fn: Listener) => () => void;
};

const Ctx = createContext<FactoryState | null>(null);

const MAX_RECENT = 300;
/** How often to retry loading while the orchestrator is unreachable. */
const RETRY_MS = 5000;

/** Events that change what the dashboard lists, so it reloads (debounced). */
const RELOAD_ON = new Set<FactoryEvent['type']>([
  'project.created',
  'project.deleted',
  'run.created',
  'run.stage_changed',
  'run.usage_updated',
  'notification.created',
  'agent.status_changed',
  'agent.hired',
  'agent.released',
  'usage.limit_hit',
  'usage.resumed',
  'deploy.succeeded',
  'preview.ready',
]);

export function FactoryProvider({ children }: { children: React.ReactNode }) {
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [runs, setRuns] = useState<RunDto[]>([]);
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [usage, setUsage] = useState<UsageDto | null>(null);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [deployments, setDeployments] = useState<DeploymentDto[]>([]);
  const [recent, setRecent] = useState<FactoryEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const listeners = useRef(new Set<Listener>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [p, r, a, u, n, d] = await Promise.all([
        api.projects(),
        api.runs(),
        api.agents(),
        api.usage(),
        api.notifications(),
        api.deployments(),
      ]);
      setProjects(p);
      setRuns(r);
      setAgents(a);
      setUsage(u);
      setNotifications(n);
      setDeployments(d);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onEvent = useCallback(
    (e: FactoryEvent) => {
      setRecent((prev) => [...prev.slice(-(MAX_RECENT - 1)), e]);
      for (const fn of listeners.current) fn(e);
      if (RELOAD_ON.has(e.type)) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void refresh(), 250);
      }
    },
    [refresh],
  );
  const stream = useEventStream(onEvent);

  // Reload when the live stream (re)connects: the orchestrator may have been down when the page
  // loaded, and nothing else would fetch the team once it is back.
  useEffect(() => {
    if (stream === 'open') void refresh();
  }, [stream, refresh]);

  // While the orchestrator is unreachable, keep trying.
  useEffect(() => {
    if (!error) return;
    const id = setInterval(() => void refresh(), RETRY_MS);
    return () => {
      clearInterval(id);
    };
  }, [error, refresh]);

  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  const value = useMemo<FactoryState>(
    () => ({
      projects,
      runs,
      agents,
      usage,
      notifications,
      deployments,
      recent,
      stream,
      error,
      refresh,
      subscribe,
    }),
    [
      projects,
      runs,
      agents,
      usage,
      notifications,
      deployments,
      recent,
      stream,
      error,
      refresh,
      subscribe,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFactory(): FactoryState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFactory must be used inside FactoryProvider');
  return v;
}

import {
  type AnswerQuestionsRequest,
  AgentDto,
  AppStatusDto,
  ArtifactDto,
  DeploymentDto,
  FactoryEvent,
  NotificationDto,
  ProjectDto,
  RunDetailDto,
  RunDto,
  SettingsDto,
  UsageDto,
  type CreateProjectRequest,
  type CreateRunRequest,
  type Gate,
  type GateDecisionRequest,
  type SettingsInput,
} from '@pixel-atelier/events';
import { z } from 'zod';

/** Error with the orchestrator's message, for showing in the UI. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(schema: z.ZodType<T>, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
    },
    cache: 'no-store',
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const msg =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `Request failed (${String(res.status)})`;
    throw new ApiRequestError(msg, res.status);
  }
  return schema.parse(body);
}

const Ok = z.object({ ok: z.literal(true) });
const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  ...(body !== undefined && { body: JSON.stringify(body) }),
});

export const api = {
  runs: () => request(z.array(RunDto), '/runs'),
  run: (id: string) => request(RunDetailDto, `/runs/${id}`),
  artifact: (runId: string, artifactId: string) =>
    request(ArtifactDto, `/runs/${runId}/artifacts/${artifactId}`),
  /** The run's event history; entries that don't match the schema are skipped. */
  runEvents: async (id: string): Promise<FactoryEvent[]> =>
    (await request(z.array(z.unknown()), `/runs/${id}/events`)).flatMap((e) => {
      const r = FactoryEvent.safeParse(e);
      return r.success ? [r.data] : [];
    }),
  createRun: (body: CreateRunRequest) => request(RunDto, '/runs', post(body)),
  answerQuestions: (runId: string, body: AnswerQuestionsRequest) =>
    request(RunDto, `/runs/${runId}/answers`, post(body)),
  /** A picture the PM made for one of its questions. */
  questionFileUrl: (runId: string, file: string) => `/api/runs/${runId}/questions/${file}`,
  decideGate: (runId: string, gate: Gate, body: GateDecisionRequest) =>
    request(RunDto, `/runs/${runId}/gates/${gate}`, post(body)),
  pause: (runId: string) => request(RunDto, `/runs/${runId}/pause`, post({})),
  resume: (runId: string) => request(RunDto, `/runs/${runId}/resume`, post({})),
  stop: (runId: string) => request(RunDto, `/runs/${runId}/stop`, post({})),
  projects: () => request(z.array(ProjectDto), '/projects'),
  createProject: (body: CreateProjectRequest) => request(ProjectDto, '/projects', post(body)),
  clearRuns: () => request(z.object({ cleared: z.int() }), '/runs/clear', { method: 'POST' }),
  clearNotifications: () => request(z.null(), '/notifications', { method: 'DELETE' }),
  deleteProject: (id: string) => request(z.null(), `/projects/${id}`, { method: 'DELETE' }),
  settings: () => request(SettingsDto, '/settings'),
  saveSettings: (body: SettingsInput) =>
    request(SettingsDto, '/settings', { method: 'PUT', body: JSON.stringify(body) }),
  /** A QA screenshot, served by the orchestrator. */
  evidenceUrl: (runId: string, file: string) => `/api/runs/${runId}/evidence/${file}`,
  agents: () => request(z.array(AgentDto), '/agents'),
  usage: () => request(UsageDto, '/usage'),
  deployments: () => request(z.array(DeploymentDto), '/deployments'),
  appStatus: (projectId: string) => request(AppStatusDto, `/projects/${projectId}/app`),
  relaunchApp: (projectId: string) =>
    request(AppStatusDto, `/projects/${projectId}/app/relaunch`, { method: 'POST' }),
  notifications: () => request(z.array(NotificationDto), '/notifications'),
  markRead: (ids: string[] | 'all') => request(Ok, '/notifications/read', post({ ids })),
};

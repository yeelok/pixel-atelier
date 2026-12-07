import type { Stage } from '@pixel-atelier/events';

/** The pipeline in order, for steppers (architecture overview §4). */
export const PIPELINE: Stage[] = [
  'queued',
  'spec',
  'questions',
  'gate_spec',
  'design',
  'gate_design',
  'build',
  'review',
  'gate_release',
  'deploy',
  'done',
];

export const STAGE_LABEL: Record<Stage, string> = {
  queued: 'Queued',
  spec: 'Spec',
  questions: 'Questions',
  gate_spec: 'Spec gate',
  design: 'Design',
  gate_design: 'Design gate',
  build: 'Build',
  review: 'Review',
  gate_release: 'Release gate',
  deploy: 'Deploy',
  done: 'Done',
  paused: 'Paused',
  failed: 'Failed',
};

export type StageTone = 'neutral' | 'active' | 'gate' | 'good' | 'bad' | 'warn';

export function stageTone(stage: Stage): StageTone {
  if (stage === 'done') return 'good';
  if (stage === 'failed') return 'bad';
  if (stage === 'paused') return 'warn';
  if (isGate(stage) || stage === 'questions') return 'gate';
  if (stage === 'queued') return 'neutral';
  return 'active';
}

export type GateStage = 'gate_spec' | 'gate_design' | 'gate_release';

export function isGate(stage: Stage): stage is GateStage {
  return stage === 'gate_spec' || stage === 'gate_design' || stage === 'gate_release';
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${String(s)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${String(m)}m ${String(s % 60)}s`;
  return `${String(Math.floor(m / 60))}h ${String(m % 60)}m`;
}

export function formatCost(usd: number): string {
  return `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${String(Math.floor(s / 60))}m ago`;
  if (s < 86_400) return `${String(Math.floor(s / 3600))}h ago`;
  return `${String(Math.floor(s / 86_400))}d ago`;
}

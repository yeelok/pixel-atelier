import type { FactoryEvent } from '@pixel-atelier/events';

import { STAGE_LABEL } from './stages';

/** One line for the activity feed, or null for events the feed skips. */
export function describeEvent(e: FactoryEvent): string | null {
  const who = e.agentId ? `${e.agentId}: ` : '';
  switch (e.type) {
    case 'project.created':
      return `Project added: ${e.data.name}`;
    case 'project.deleted':
      return `Project deleted: ${e.data.name}`;
    case 'run.created':
      return `Run created: ${e.data.title}`;
    case 'run.stage_changed': {
      const why = e.data.reason ? ` (${e.data.reason})` : '';
      return `${STAGE_LABEL[e.data.from]} → ${STAGE_LABEL[e.data.to]}${why}`;
    }
    case 'agent.status_changed':
      return e.data.task ? `${who}${e.data.status} · ${e.data.task}` : `${who}${e.data.status}`;
    case 'agent.tool_used':
      return `${who}${e.data.summary}`;
    case 'artifact.created':
      return `New ${e.data.kind}: ${e.data.title}`;
    case 'tests.result':
      return `Tests: ${String(e.data.passed)} passed, ${String(e.data.failed)} failed`;
    case 'ci.result':
      return `CI ${e.data.status}`;
    case 'gate.opened':
      return `Waiting for you at the ${e.data.gate} gate`;
    case 'gate.decided':
      return e.data.auto
        ? `${e.data.gate} gate passed on its own`
        : `${e.data.gate} gate ${e.data.decision}${e.data.comment ? `: ${e.data.comment}` : ''}`;
    case 'questions.asked':
      return `The PM has ${String(e.data.count)} question${e.data.count === 1 ? '' : 's'} for you`;
    case 'questions.answered':
      return 'You answered the PM';
    case 'preview.ready':
      return `Preview running at ${e.data.url}`;
    case 'deploy.succeeded':
      return `Deployed to ${e.data.url}`;
    case 'usage.limit_hit':
      return `Usage limit reached; resumes ${new Date(e.data.resetsAt).toLocaleString()}`;
    case 'usage.resumed':
      return 'Usage window reset; work resumes';
    case 'notification.created':
      return e.data.title;
    case 'agent.hired':
      return `Temp ${e.data.role} hired`;
    case 'agent.released':
      return `Temp ${e.data.role} left`;
    case 'agent.output':
    case 'run.usage_updated':
    case 'usage.snapshot':
      return null;
  }
}

import type { FactoryEvent, Stage } from '@pixel-atelier/events';
import { describe, expect, it } from 'vitest';

import { buildStory, roleOfAgent, type ArtifactSummary } from './story';

const RUN = '01M8YDX9GM4NTXJQZ70Y3ZYDJC';

/** A scripted history: each call is one second after the last. */
function history() {
  const events: FactoryEvent[] = [];
  const artifacts: ArtifactSummary[] = [];
  let t = 0;
  const next = () => {
    t++;
    const ts = new Date(Date.UTC(2026, 11, 4, 10, 0, t)).toISOString();
    return { id: `01M90000000000000000000${String(t).padStart(3, '0')}`, ts };
  };
  const push = (type: string, data: object, agentId?: string) => {
    events.push({
      ...next(),
      runId: RUN,
      type,
      data,
      ...(agentId && { agentId }),
    } as unknown as FactoryEvent);
  };
  const h = {
    events,
    artifacts,
    move(from: Stage, to: Stage, reason?: string) {
      push('run.stage_changed', { from, to, ...(reason && { reason }) });
      return h;
    },
    work(agentId: string) {
      push('agent.status_changed', { status: 'working', task: 'x' }, agentId);
      return h;
    },
    doc(stage: Stage, kind: ArtifactSummary['kind'], title: string) {
      const { id, ts } = next();
      artifacts.push({ id, runId: RUN, kind, title, stage, createdAt: ts });
      return h;
    },
    tests(passed: number, failed = 0) {
      push('tests.result', { passed, failed, skipped: 0, durationMs: 10 });
      return h;
    },
    decide(
      gate: 'spec' | 'design' | 'release',
      decision: 'approved' | 'rejected',
      comment?: string,
    ) {
      push('gate.decided', { gate, decision, ...(comment && { comment }) });
      return h;
    },
    deployed() {
      push('deploy.succeeded', { url: 'http://localhost:41000', port: 41000 });
      return h;
    },
  };
  return h;
}

const states = (rounds: ReturnType<typeof buildStory>) =>
  rounds.map((r) => r.steps.map((s) => `${s.stage}:${s.state}`));

describe('buildStory', () => {
  it('tells a clean run as one round, with who did what and what came out', () => {
    const h = history()
      .move('queued', 'spec')
      .work('pm')
      .doc('spec', 'spec', 'Spec')
      .move('spec', 'gate_spec')
      .decide('spec', 'approved')
      .move('gate_spec', 'design')
      .work('architect')
      .doc('design', 'design', 'Design')
      .doc('design', 'plan', 'Task plan')
      .move('design', 'gate_design')
      .decide('design', 'approved')
      .move('gate_design', 'build')
      .work('temp-engineer-1')
      .work('engineer')
      .tests(12)
      .move('build', 'review')
      .move('review', 'gate_release')
      .decide('release', 'approved')
      .move('gate_release', 'deploy')
      .deployed()
      .move('deploy', 'done');
    const story = buildStory({ artifacts: h.artifacts }, h.events);
    expect(states(story)).toEqual([
      [
        'spec:done',
        'gate_spec:approved',
        'design:done',
        'gate_design:approved',
        'build:done',
        'review:done',
        'gate_release:approved',
        'deploy:done',
      ],
    ]);
    const [spec, , design, , build, , , deploy] = story[0]?.steps ?? [];
    expect(spec?.agents).toEqual(['pm']);
    expect(spec?.summary).toBe('Spec');
    expect(design?.summary).toBe('Design, Task plan');
    expect(build?.agents).toEqual(['temp-engineer-1', 'engineer']);
    expect(build?.summary).toBe('12 tests passed');
    expect(deploy?.summary).toBe('Deployed');
    expect(spec?.endedAt).toBe(story[0]?.steps[1]?.startedAt);
  });

  it('starts a new round when the owner sends a gate back, with their comment as the cause', () => {
    const h = history()
      .move('queued', 'spec')
      .doc('spec', 'spec', 'Spec')
      .move('spec', 'gate_spec')
      .decide('spec', 'rejected', 'Add a search box.')
      .move('gate_spec', 'spec')
      .doc('spec', 'spec', 'Spec')
      .move('spec', 'gate_spec');
    const story = buildStory({ artifacts: h.artifacts }, h.events);
    expect(states(story)).toEqual([
      ['spec:done', 'gate_spec:rejected'],
      ['spec:done', 'gate_spec:waiting'],
    ]);
    expect(story[1]?.cause).toBe('You sent it back: Add a search box.');
    // Each round's spec step has its own document.
    expect(story.map((r) => r.steps[0]?.artifacts.length)).toEqual([1, 1]);
  });

  it('marks a failed deploy as sent back and carries its reason into the next round', () => {
    const h = history()
      .move('queued', 'deploy')
      .move('deploy', 'build', 'Deploy failed (the app process exited).')
      .work('engineer');
    const story = buildStory({ artifacts: h.artifacts }, h.events);
    expect(states(story)).toEqual([['deploy:sent_back'], ['build:working']]);
    expect(story[0]?.steps[0]?.note).toBe('Deploy failed (the app process exited).');
    expect(story[1]?.cause).toBe('Deploy failed (the app process exited).');
  });

  it('keeps one step through a pause and resume, and shows a stop', () => {
    const resumed = history()
      .move('queued', 'spec')
      .move('spec', 'paused', 'Claude authentication failed')
      .move('paused', 'queued')
      .move('queued', 'spec')
      .move('spec', 'gate_spec');
    expect(states(buildStory({ artifacts: [] }, resumed.events))).toEqual([
      ['spec:done', 'gate_spec:waiting'],
    ]);

    const stopped = history()
      .move('queued', 'deploy')
      .move('deploy', 'paused', 'Could not merge the pull request')
      .move('paused', 'failed');
    const story = buildStory({ artifacts: [] }, stopped.events);
    expect(states(story)).toEqual([['deploy:stopped']]);
    expect(story[0]?.steps[0]?.note).toBe('Could not merge the pull request');
  });

  it('reads the role from an agent id', () => {
    expect(roleOfAgent('temp-engineer-1')).toBe('engineer');
    expect(roleOfAgent('qa')).toBe('qa');
  });
});

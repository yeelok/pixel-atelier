import { describe, expect, it } from 'vitest';

import {
  ROLE_ORDER,
  GATE_CHECK_PATH,
  QA_PLAN_PATH,
  buildPrompt,
  designPrompt,
  getRole,
  parseAcceptanceCriteria,
  parseManifest,
  qaPlanPrompt,
  reviewPrompt,
  specPrompt,
} from './index.js';

const ctx = {
  runId: '01JF0000000000000000000000',
  kind: 'greenfield' as const,
  title: 'Todo app',
  input: 'A todo list',
  feedback: [],
};

describe('roles', () => {
  it('defines every core role with shared safety rules', () => {
    for (const r of ROLE_ORDER) {
      expect(getRole(r).systemPrompt).toContain('Never run `git push`');
    }
  });
});

describe('prompts', () => {
  it('names the spec path and acceptance criteria format', () => {
    const p = specPrompt(ctx);
    expect(p).toContain('docs/runs/01JF0000000000000000000000/spec.md');
    expect(p).toContain('AC-n');
    expect(p).not.toContain('Feedback to address');
  });

  it('asks the PM whether the owner needs to look', () => {
    const p = specPrompt(ctx);
    expect(p).toContain(GATE_CHECK_PATH);
    expect(p).toContain('"askOwner"');
  });

  it('tells the Architect and Engineer about the Dockerfile only when the factory uses it', () => {
    const engineer = buildPrompt({ ...ctx, dockerfile: true });
    expect(engineer).toContain('`Dockerfile` at the repository root');
    expect(engineer).toContain('`docker build` and `docker run`');
    const architect = designPrompt({ ...ctx, dockerfile: true });
    expect(architect).toContain('`.dockerignore`');
    expect(architect).not.toContain('docker run');
    expect(buildPrompt(ctx)).not.toContain('Dockerfile');
  });

  it('tells them how a compose app runs, and how the Engineer checks one', () => {
    const architect = designPrompt({ ...ctx, dockerfile: true });
    expect(architect).toContain('`compose.yaml`');
    expect(architect).toContain('named `app`');
    expect(architect).toContain('`"service"`');
    expect(architect).toContain('`${NAME}`');
    expect(architect).not.toContain('docker compose --project-name');
    const engineer = buildPrompt({ ...ctx, dockerfile: true });
    expect(engineer).toContain(
      'docker compose --project-name check-01jf0000000000000000000000 down --volumes --rmi local',
    );
    expect(buildPrompt(ctx)).not.toContain('compose');
  });

  it('adds the no-comments rule only when it is on', () => {
    expect(buildPrompt({ ...ctx, rules: { noComments: true } })).toContain('No comments in code');
    expect(buildPrompt({ ...ctx, rules: { noComments: false } })).not.toContain('No comments');
    expect(reviewPrompt({ ...ctx, baseRef: 'main', rules: { noComments: true } })).toContain(
      'no comments in code',
    );
  });

  it('asks the reviewer for risk and whether the owner should look', () => {
    const p = reviewPrompt({ ...ctx, baseRef: 'main' });
    expect(p).toContain('"risk"');
    expect(p).toContain('"askOwner"');
  });

  it('has QA plan checks for every criterion', () => {
    const p = qaPlanPrompt({
      ...ctx,
      appUrl: 'http://app:3000',
      criteria: [
        { id: 'AC-1', text: 'Add a todo' },
        { id: 'AC-2', text: 'List todos' },
      ],
    });
    expect(p).toContain(QA_PLAN_PATH);
    expect(p).toContain('running at http://app:3000.');
    expect(p).toContain('- AC-1: Add a todo\n- AC-2: List todos');
  });

  it('includes feedback when sent back', () => {
    const p = buildPrompt({ ...ctx, feedback: [{ source: 'Reviewer', text: 'Fix the XSS' }] });
    expect(p).toContain('### From Reviewer');
    expect(p).toContain('Fix the XSS');
  });
});

describe('conventions', () => {
  it('parses acceptance criteria checklists', () => {
    const md =
      '# Spec\n- [ ] AC-1: Users can add a todo\n* [x] AC-2 - Todos persist\n- [ ] not one';
    expect(parseAcceptanceCriteria(md)).toEqual([
      { id: 'AC-1', text: 'Users can add a todo' },
      { id: 'AC-2', text: 'Todos persist' },
    ]);
  });

  it('parses a manifest with defaults', () => {
    const m = parseManifest('{"install":"npm ci","test":"npm test","start":"npm start"}');
    expect(m.port).toBe(3000);
    expect(m.healthPath).toBe('/');
    expect(() => parseManifest('{"install":"npm ci"}')).toThrow();
  });
});

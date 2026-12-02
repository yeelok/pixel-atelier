import { describe, expect, it } from 'vitest';

import {
  ROLE_ORDER,
  buildPrompt,
  getRole,
  parseAcceptanceCriteria,
  parseManifest,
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

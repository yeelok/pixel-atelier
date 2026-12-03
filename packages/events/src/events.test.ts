import { describe, expect, it } from 'vitest';

import { FactoryEvent, SettingsDto, createEvent, parseEvent, safeParseEvent } from './index.js';

const RUN_ID = '01JF0000000000000000000000';
const FIXED = new Date('2026-12-03T10:00:00.000Z');

describe('createEvent', () => {
  it('adds a ULID id and ISO timestamp', () => {
    const e = createEvent('gate.opened', { gate: 'spec' }, { runId: RUN_ID }, FIXED);
    expect(e.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(e.ts).toBe('2026-12-03T10:00:00.000Z');
    expect(e.runId).toBe(RUN_ID);
    expect(e.type).toBe('gate.opened');
    expect(e.data.gate).toBe('spec');
  });

  it('produces ids that sort by time', () => {
    const a = createEvent('usage.resumed', {}, {}, new Date('2026-12-03T10:00:00Z'));
    const b = createEvent('usage.resumed', {}, {}, new Date('2026-12-03T10:00:01Z'));
    expect(a.id < b.id).toBe(true);
  });

  it('keeps ids ordered within the same millisecond', () => {
    const ids = Array.from({ length: 50 }, () => createEvent('usage.resumed', {}, {}, FIXED).id);
    expect([...ids].sort()).toEqual(ids);
  });

  it('throws on invalid data', () => {
    expect(() =>
      // @ts-expect-error invalid gate name is also a compile-time error
      createEvent('gate.opened', { gate: 'lunch' }),
    ).toThrow();
  });
});

describe('parseEvent', () => {
  it('accepts a valid event from the wire', () => {
    const wire: unknown = JSON.parse(
      JSON.stringify(
        createEvent(
          'agent.tool_used',
          { tool: 'Edit', summary: 'Editing page.tsx' },
          { agentId: 'engineer' },
        ),
      ),
    );
    const e = parseEvent(wire);
    expect(e.type).toBe('agent.tool_used');
    if (e.type === 'agent.tool_used') {
      expect(e.data.summary).toBe('Editing page.tsx');
    }
  });

  it('accepts temp-hire agent ids', () => {
    const e = createEvent('agent.hired', { role: 'engineer' }, { agentId: 'temp-engineer-1' });
    expect(parseEvent(e).agentId).toBe('temp-engineer-1');
  });

  it('rejects unknown event types', () => {
    const result = safeParseEvent({
      id: '01JF0000000000000000000000',
      ts: FIXED.toISOString(),
      type: 'agent.teleported',
      data: {},
    });
    expect(result.success).toBe(false);
  });

  it('rejects a malformed id', () => {
    const result = safeParseEvent({
      id: 'not-a-ulid',
      ts: FIXED.toISOString(),
      type: 'usage.resumed',
      data: {},
    });
    expect(result.success).toBe(false);
  });

  it('validates per-type data (usage percent bounds)', () => {
    const result = FactoryEvent.safeParse({
      id: '01JF0000000000000000000000',
      ts: FIXED.toISOString(),
      type: 'usage.snapshot',
      data: { usedPercent: 140, queueLength: 0 },
    });
    expect(result.success).toBe(false);
  });
});

describe('SettingsDto', () => {
  it('fills defaults: AI-decided gates, no comments, default models', () => {
    expect(SettingsDto.parse({})).toEqual({
      models: {},
      gates: { spec: 'auto', design: 'auto', release: 'auto' },
      rules: { noComments: true },
    });
    expect(SettingsDto.parse({ gates: { release: 'always' } }).gates).toEqual({
      spec: 'auto',
      design: 'auto',
      release: 'always',
    });
  });

  it('accepts model aliases and ids, and refuses anything else', () => {
    const models = (m: object) => SettingsDto.safeParse({ models: m }).success;
    expect(models({ build: 'sonnet', review: 'claude-opus-5-5', qa: null })).toBe(true);
    expect(models({ build: 'Sonnet; rm -rf /' })).toBe(false);
    expect(models({ build: '--dangerously-skip-permissions' })).toBe(false);
  });
});

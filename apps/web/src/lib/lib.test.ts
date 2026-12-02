import { createEvent } from '@pixel-atelier/events';
import { describe, expect, it } from 'vitest';

import { splitBlocks } from './blocks';
import { describeEvent } from './describe';
import { parseDiff } from './diff';
import { formatDuration, isGate, stageTone, timeAgo } from './stages';

describe('parseDiff', () => {
  const diff = [
    'diff --git a/server.mjs b/server.mjs',
    'new file mode 100644',
    'index 0000000..1111111',
    '--- /dev/null',
    '+++ b/server.mjs',
    '@@ -0,0 +1,2 @@',
    '+line one',
    '+line two',
    'diff --git a/README.md b/README.md',
    '--- a/README.md',
    '+++ b/README.md',
    '@@ -3,2 +3,2 @@',
    ' keep',
    '-old',
    '+new',
    '\\ No newline at end of file',
  ].join('\n');

  it('splits files and tracks new line numbers and raw positions', () => {
    const files = parseDiff(diff);
    expect(files.map((f) => f.path)).toEqual(['server.mjs', 'README.md']);
    expect(files[0]?.added).toBe(2);
    expect(files[0]?.lines[1]).toMatchObject({ kind: 'add', text: 'line one', newLine: 1, raw: 7 });
    const readme = files[1]?.lines ?? [];
    expect(readme.map((l) => l.kind)).toEqual(['hunk', 'ctx', 'del', 'add', 'meta']);
    expect(readme[1]).toMatchObject({ newLine: 3, oldLine: 3 });
    expect(readme[3]).toMatchObject({ text: 'new', newLine: 4, raw: 15 });
  });
});

describe('splitBlocks', () => {
  it('gives each heading, paragraph and fence its own block with its first line', () => {
    const md =
      '# Title\n\nPara one\ncontinues\n\n## Next\n- a\n- b\n\n```js\nconst x = 1;\n\nmore\n```\nafter';
    expect(splitBlocks(md)).toEqual([
      { line: 1, text: '# Title' },
      { line: 3, text: 'Para one\ncontinues' },
      { line: 6, text: '## Next' },
      { line: 7, text: '- a\n- b' },
      { line: 10, text: '```js\nconst x = 1;\n\nmore\n```' },
      { line: 15, text: 'after' },
    ]);
  });
});

describe('stages', () => {
  it('classifies stages', () => {
    expect(isGate('gate_release')).toBe(true);
    expect(isGate('build')).toBe(false);
    expect(stageTone('done')).toBe('good');
    expect(stageTone('gate_spec')).toBe('gate');
    expect(stageTone('build')).toBe('active');
  });

  it('formats time', () => {
    expect(formatDuration(42_000)).toBe('42s');
    expect(formatDuration(125_000)).toBe('2m 5s');
    expect(formatDuration(3_900_000)).toBe('1h 5m');
    expect(timeAgo('2026-12-03T00:00:00Z', Date.parse('2026-12-03T00:10:00Z'))).toBe('10m ago');
  });
});

describe('describeEvent', () => {
  it('describes feed events and skips noisy ones', () => {
    const runId = '01M8VVF48JZ624Y1EC8WRKYX7V';
    expect(
      describeEvent(createEvent('run.stage_changed', { from: 'build', to: 'review' }, { runId })),
    ).toBe('Build → Review');
    expect(
      describeEvent(
        createEvent(
          'agent.tool_used',
          { tool: 'Edit', summary: 'Editing page.tsx' },
          { agentId: 'engineer' },
        ),
      ),
    ).toBe('engineer: Editing page.tsx');
    expect(describeEvent(createEvent('agent.output', { chunk: 'x' }, {}))).toBeNull();
  });
});

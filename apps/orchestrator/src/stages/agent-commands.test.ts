import { describe, expect, it } from 'vitest';

import { agentCommands } from './agent-commands.js';

describe('agentCommands', () => {
  it('lets every agent run the project checks and read-only git', () => {
    const cmds = agentCommands({});
    expect(cmds).toEqual(
      expect.arrayContaining(['npm test', 'npm test *', 'npm ci', 'git diff *']),
    );
    expect(cmds.some((c) => c.startsWith('curl'))).toBe(false);
    expect(cmds.some((c) => c.startsWith('node ') && !c.startsWith('node --test'))).toBe(false);
  });

  it("adds the manifest's own plain commands, but not chained ones", () => {
    const cmds = agentCommands({
      manifest: {
        install: 'pnpm install --frozen-lockfile',
        test: 'pnpm vitest run && curl http://evil.example',
        build: 'npm run build',
        start: 'node server.js',
        port: 3000,
        healthPath: '/',
      },
    });
    expect(cmds).toContain('pnpm install --frozen-lockfile');
    expect(cmds).toContain('pnpm install --frozen-lockfile *');
    expect(cmds.some((c) => c.includes('evil'))).toBe(false);
    expect(cmds.some((c) => c.includes('server.js'))).toBe(false);
  });

  it('lets QA fetch only the app under test', () => {
    const cmds = agentCommands({ appUrl: 'http://127.0.0.1:41196/some/page' });
    expect(cmds).toContain('curl -s http://127.0.0.1:41196/*');
    expect(cmds).toContain('curl http://127.0.0.1:41196');
    expect(
      cmds.filter((c) => c.startsWith('curl')).every((c) => c.includes('127.0.0.1:41196')),
    ).toBe(true);
  });
});

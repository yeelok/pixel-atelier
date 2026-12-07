import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import {
  GATE_CHECK_PATH,
  MANIFEST_PATH,
  QA_PLAN_PATH,
  QUESTIONS_DIR,
  QUESTIONS_PATH,
  REVIEW_PATH,
  designPath,
  specPath,
  tasksPath,
} from '@pixel-atelier/roles';
import type { AgentActivity, AgentRequest, FakeScript } from '@pixel-atelier/runtime';

/**
 * Scripted "agents" that build a tiny but real Node.js app, for demoing the dashboard and for
 * end-to-end tests without spending Claude usage (`RUNTIME=fake`).
 */
export function fakeAgentScript(opts: { delayMs?: number } = {}): FakeScript {
  const delay = opts.delayMs ?? 0;
  const pause = () => (delay > 0 ? new Promise((r) => setTimeout(r, delay)) : Promise.resolve());

  return async (req: AgentRequest, emit: (a: AgentActivity) => void) => {
    const write = async (rel: string, content: string) => {
      emit({ type: 'tool_use', tool: 'Write', summary: `Writing ${rel.split('/').pop() ?? rel}` });
      await pause();
      const full = join(req.workspaceDir, rel);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, content);
    };
    emit({ type: 'thinking' });
    await pause();
    const runId = req.runId;
    const title = /^# Run [^:]+: (.+)$/m.exec(req.prompt)?.[1] ?? 'App';
    /** A title asking for review ("… [ask]") makes every agent ask for the owner. */
    const ask = /\[ask\]/i.test(title);
    const ownerCheck = (routine: string) =>
      write(
        GATE_CHECK_PATH,
        `${JSON.stringify({ askOwner: ask, reasons: [ask ? 'The title asks for review' : routine] })}\n`,
      );

    switch (req.role) {
      case 'pm':
        emit({ type: 'tool_use', tool: 'Read', summary: 'Reading the request' });
        await pause();
        // A title with "[questions]" asks the owner first, with a picture and a page (FR-033).
        if (
          /\[questions\]/i.test(title) &&
          req.prompt.includes('## First: questions for the owner') &&
          !req.prompt.includes("## The owner's answers")
        ) {
          await write(`${QUESTIONS_DIR}/q1-who.svg`, FAKE_SVG);
          await write(`${QUESTIONS_DIR}/q2-speed.html`, FAKE_HTML);
          await write(QUESTIONS_PATH, `${JSON.stringify(FAKE_QUESTIONS, null, 2)}\n`);
          break;
        }
        await write(
          specPath(runId),
          `# ${title}\n\n## Summary\nA one-page web app that greets visitors.\n\n## User stories\n- As a visitor, I want to see a greeting, so that I know the app works.\n\n## Acceptance criteria\n- [ ] AC-1: GET / returns HTTP 200 with a page containing "Hello from PixelAtelier".\n- [ ] AC-2: GET /health returns {"ok":true}.\n- [ ] AC-3: server.mjs exports its request handler, so the tests can drive it.\n\n## Out of scope\n- Accounts, persistence.\n\n## Assumptions\n- Demo spec written by the fake runtime.\n`,
        );
        await ownerCheck('Small, clear request with two checkable criteria');
        break;
      case 'architect':
        await write(
          designPath(runId),
          `# Design\n\nA single Node.js HTTP server (\`server.mjs\`), no dependencies. Tests start the server on a random port and check both routes.\n`,
        );
        await write(
          'docs/adr/0001-tech-stack.md',
          `# 1. Tech stack\n\n- Status: Accepted\n\n## Decision\nPlain Node.js \`http\`, no framework: the app is two routes.\n`,
        );
        await write(
          tasksPath(runId),
          `# Tasks\n\n- [ ] Server with / and /health (AC-1, AC-2)\n- [ ] Tests for both routes\n`,
        );
        await write(
          MANIFEST_PATH,
          `${JSON.stringify(
            {
              install: 'true',
              test: 'node test.mjs',
              build: 'node --check server.mjs',
              start: 'node server.mjs',
              port: 3000,
              healthPath: '/health',
            },
            null,
            2,
          )}\n`,
        );
        await write(
          'package.json',
          `${JSON.stringify({ name: 'demo-app', private: true, type: 'module' }, null, 2)}\n`,
        );
        await ownerCheck('Plain Node.js server, two tasks, no data or outside services');
        break;
      case 'engineer':
        emit({ type: 'tool_use', tool: 'Read', summary: 'Reading tasks.md' });
        await pause();
        await write(
          'server.mjs',
          `import { createServer } from 'node:http';\n\nexport function handler(req, res) {\n  if (req.url === '/health') {\n    res.writeHead(200, { 'content-type': 'application/json' });\n    return res.end(JSON.stringify({ ok: true }));\n  }\n  res.writeHead(200, { 'content-type': 'text/html' });\n  res.end('<!doctype html><title>Demo</title><h1>Hello from PixelAtelier</h1>');\n}\n\nif (import.meta.url === \`file://\${process.argv[1]}\`) {\n  const port = Number(process.env.PORT ?? 3000);\n  createServer(handler).listen(port, () => console.log('listening on', port));\n}\n`,
        );
        await write(
          'test.mjs',
          `import { createServer } from 'node:http';\nimport { mkdirSync, writeFileSync } from 'node:fs';\nimport { handler } from './server.mjs';\n\nconst srv = createServer(handler).listen(0);\nawait new Promise((r) => srv.once('listening', r));\nconst base = \`http://127.0.0.1:\${srv.address().port}\`;\nlet passed = 0, failed = 0;\nconst check = (ok, name) => { ok ? passed++ : failed++; console.log(ok ? 'ok' : 'FAIL', name); };\nconst home = await fetch(base + '/');\ncheck(home.status === 200 && (await home.text()).includes('Hello from PixelAtelier'), 'AC-1 greeting');\nconst health = await fetch(base + '/health');\ncheck((await health.json()).ok === true, 'AC-2 health');\nsrv.close();\nmkdirSync('.pixel-atelier', { recursive: true });\nwriteFileSync('.pixel-atelier/test-results.json', JSON.stringify({ numPassedTests: passed, numFailedTests: failed, numPendingTests: 0, numTodoTests: 0 }));\nprocess.exit(failed ? 1 : 0);\n`,
        );
        // Used when the factory runs apps from their Dockerfile (ADR-0009).
        await write(
          'Dockerfile',
          'FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nCMD ["node", "server.mjs"]\n',
        );
        await write('.dockerignore', 'node_modules\n.git\n.pixel-atelier\n');
        emit({ type: 'tool_use', tool: 'Bash', summary: 'Running tests…' });
        await pause();
        break;
      case 'reviewer':
        emit({ type: 'tool_use', tool: 'Bash', summary: 'Running git diff' });
        await pause();
        await write(
          REVIEW_PATH,
          `${JSON.stringify(
            {
              verdict: 'approve',
              summary: 'Small, clear change with tests for both acceptance criteria.',
              findings: [
                {
                  file: 'server.mjs',
                  line: 9,
                  severity: 'nit',
                  comment: 'Consider a 404 for unknown paths.',
                },
              ],
              risk: 'low',
              askOwner: ask,
              ownerReasons: [ask ? 'The title asks for review' : 'Two small routes, fully tested'],
            },
            null,
            2,
          )}\n`,
        );
        break;
      case 'qa': {
        const url = /running at (\S+)\./.exec(req.prompt)?.[1] ?? '';
        emit({ type: 'tool_use', tool: 'Bash', summary: `Looking at ${url}` });
        await pause();
        await write(
          QA_PLAN_PATH,
          `${JSON.stringify(
            {
              checks: [
                {
                  criterion: 'AC-1',
                  title: 'The home page greets the visitor',
                  steps: [
                    { do: 'goto', path: '/' },
                    { do: 'expectText', text: 'Hello from PixelAtelier' },
                  ],
                },
                {
                  criterion: 'AC-2',
                  title: 'The health check answers',
                  steps: [
                    {
                      do: 'request',
                      method: 'GET',
                      path: '/health',
                      status: 200,
                      contains: '"ok":true',
                    },
                  ],
                },
                {
                  criterion: 'AC-3',
                  title: 'The tests drive the exported handler',
                  manual: 'This is about the code, not something a visitor can see.',
                  tests: ['test.mjs'],
                },
              ],
            },
            null,
            2,
          )}\n`,
        );
        break;
      }
      case 'devops':
        break;
    }
    emit({ type: 'text', text: `Done: ${req.role} work for "${title}".` });
    return { text: 'done' };
  };
}

const FAKE_QUESTIONS = {
  intro: 'Two quick choices before I write the spec.',
  questions: [
    {
      id: 'Q1',
      kind: 'functional',
      topic: 'Visitors',
      question: 'Who sees the greeting?',
      why: 'Anyone is simplest: no sign-in.',
      options: [
        { id: 'anyone', label: 'Anyone', detail: 'No sign-in.', recommended: true },
        { id: 'members', label: 'Members only', detail: 'Visitors sign in first.' },
      ],
      visual: { file: 'q1-who.svg', caption: 'Who gets in, for each option' },
    },
    {
      id: 'Q2',
      kind: 'non_functional',
      topic: 'Speed',
      question: 'How fast should the page open?',
      why: 'Under a second is easy for one page.',
      options: [
        { id: 'fast', label: 'Under 1 second', recommended: true },
        { id: 'ok', label: 'Under 3 seconds' },
      ],
      visual: { file: 'q2-speed.html', caption: 'Load time for each option' },
    },
  ],
};

const FAKE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80" font-family="sans-serif" font-size="12"><rect x="4" y="20" width="90" height="40" rx="6" fill="#dbeafe"/><text x="49" y="44" text-anchor="middle">Visitor</text><path d="M96 40h40" stroke="#334155" stroke-width="2"/><rect x="140" y="20" width="96" height="40" rx="6" fill="#dcfce7"/><text x="188" y="44" text-anchor="middle">Greeting</text></svg>
`;

const FAKE_HTML = `<!doctype html><meta charset="utf-8"><style>body{font:13px sans-serif;margin:8px}.bar{height:18px;background:#60a5fa;margin:4px 0;color:#fff;padding-left:6px}</style><div class="bar" style="width:30%">1 s</div><div class="bar" style="width:90%">3 s</div>
`;

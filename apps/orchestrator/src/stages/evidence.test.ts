import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { EvidenceReport } from '@pixel-atelier/events';

import { PlaywrightEvidence, creditTests, describeStep, type QaPlan } from './evidence.js';

/** A tiny app with a form, an API, and a page that tries to load from another site. */
describe('PlaywrightEvidence', () => {
  let server: Server;
  let base = '';
  let dir = '';
  let outside = 0;
  let other: Server;

  beforeAll(async () => {
    other = createServer((_req, res) => {
      outside++;
      res.end('x');
    }).listen(0, '127.0.0.1');
    await new Promise((r) => other.once('listening', r));
    const otherAddr = other.address();
    const otherPort = typeof otherAddr === 'object' && otherAddr ? otherAddr.port : 0;
    server = createServer((req, res) => {
      if (req.url === '/api/items') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('[{"name":"Milk"}]');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        `<!doctype html><title>Shop</title><img src="http://127.0.0.1:${String(otherPort)}/track.png">
        <label>Item <input id="i"></label><button onclick="document.getElementById('out').textContent='Added '+document.getElementById('i').value">Add</button>
        <p id="out"></p>`,
      );
    }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const addr = server.address();
    base = `http://127.0.0.1:${String(typeof addr === 'object' && addr ? addr.port : 0)}`;
    dir = await mkdtemp(join(tmpdir(), 'pa-evidence-'));
  });

  afterAll(async () => {
    server.close();
    other.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('runs browser and HTTP steps, keeps screenshots, and reports what failed', async () => {
    const plan: QaPlan = {
      checks: [
        {
          criterion: 'AC-1',
          title: 'Add an item',
          steps: [
            { do: 'goto', path: '/' },
            { do: 'fill', label: 'Item', value: 'Milk' },
            { do: 'click', role: 'button', name: 'Add' },
            { do: 'expectText', text: 'Added Milk' },
          ],
        },
        {
          criterion: 'AC-2',
          title: 'The API lists items',
          steps: [{ do: 'request', path: '/api/items', status: 200, contains: 'Milk' }],
        },
        {
          criterion: 'AC-3',
          title: 'Shows a total',
          steps: [
            { do: 'goto', path: '/' },
            { do: 'expectText', text: 'Total', ms: 1 },
          ],
        },
        { criterion: 'AC-4', title: '', steps: [], manual: 'Needs a real printer' },
      ],
    };
    const runner = new PlaywrightEvidence(dir);
    const report = await runner.run({
      runId: 'RUN',
      target: 'preview',
      baseUrl: base,
      plan,
      criteria: [
        { id: 'AC-1', text: 'Users can add an item' },
        { id: 'AC-2', text: 'The API lists items' },
        { id: 'AC-3', text: 'The page shows a total' },
        { id: 'AC-4', text: 'Receipts print' },
        { id: 'AC-5', text: 'Forgotten by QA' },
      ],
    });
    expect(report.checks.map((c) => [c.criterion, c.status])).toEqual([
      ['AC-1', 'passed'],
      ['AC-2', 'passed'],
      ['AC-3', 'failed'],
      ['AC-4', 'not_checked'],
      ['AC-5', 'not_checked'],
    ]);
    const [add, api, total, manual, missing] = report.checks;
    expect(add?.steps.map((s) => s.text)).toEqual([
      'Open /',
      'Type "Milk" into "Item"',
      'Click button "Add"',
      'See "Added Milk"',
    ]);
    expect(add?.shots).toEqual([{ file: 'preview-ac-1.png', caption: 'Result' }]);
    const png = await readFile(join(dir, 'RUN', 'preview-ac-1.png'));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(api?.shots).toEqual([]);
    expect(api?.steps[0]?.output).toBe('HTTP 200\n[{"name":"Milk"}]');
    expect(total?.steps.at(-1)).toMatchObject({ ok: false, text: 'See "Total"' });
    expect(total?.shots[0]?.caption).toBe('Where it failed');
    expect(manual?.note).toBe('Needs a real printer');
    expect(missing?.note).toBe('QA wrote no check for this criterion.');
    // The app may not reach other sites from the browser.
    expect(outside).toBe(0);
  }, 60_000);

  it('describes steps in plain words', () => {
    expect(describeStep({ do: 'request', method: 'post', path: '/api', status: 201 })).toBe(
      'POST /api → expect status 201',
    );
    expect(describeStep({ do: 'press', key: 'Enter' })).toBe('Press Enter');
  });
});

describe('creditTests', () => {
  const check = (criterion: string, status: 'passed' | 'not_checked', tests?: string[]) => ({
    criterion,
    text: '',
    title: criterion,
    status,
    steps: [],
    shots: [],
    note: 'Not visible from outside.',
    ...(tests && { tests }),
  });
  const report: EvidenceReport = {
    target: 'preview',
    url: 'http://x',
    checks: [
      check('AC-1', 'passed'),
      check('AC-2', 'not_checked', ['test/a.test.js', 'test/b.test.js']),
      check('AC-3', 'not_checked'),
      check('AC-4', 'not_checked', ['test/changed.test.js']),
      check('AC-5', 'not_checked', ['../outside.js', '/etc/passwd', '-x']),
    ],
  };

  it('counts named tests in the reviewed code and leaves everything else for the owner', async () => {
    const asked: string[] = [];
    const reviewed = new Set(['test/a.test.js', 'test/b.test.js']);
    const out = await creditTests(report, (f) => {
      asked.push(f);
      return Promise.resolve(reviewed.has(f));
    });
    expect(out.checks.map((c) => [c.criterion, c.status])).toEqual([
      ['AC-1', 'passed'],
      ['AC-2', 'tested'],
      ['AC-3', 'not_checked'],
      ['AC-4', 'not_checked'],
      ['AC-5', 'not_checked'],
    ]);
    expect(out.checks[3]?.note).toBe(
      "Not visible from outside. The tests named for it (test/changed.test.js) are not in the reviewed code, so they don't count.",
    );
    // Paths that could leave the repository are never looked up.
    expect(asked).toEqual(['test/a.test.js', 'test/b.test.js', 'test/changed.test.js']);
  });
});

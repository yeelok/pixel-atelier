import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { EvidenceCheck, EvidenceReport } from '@pixel-atelier/events';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from 'playwright-core';
import { z } from 'zod';

/**
 * A QA plan: for each acceptance criterion, browser or HTTP steps that show it working, or why
 * it can't be checked that way. Written by the QA agent; run by the orchestrator, so the
 * screenshots and responses are the factory's own evidence rather than the agent's account.
 */
export const QaStep = z.object({
  do: z.enum([
    'goto',
    'click',
    'fill',
    'select',
    'check',
    'press',
    'expectText',
    'expectNoText',
    'expectUrl',
    'request',
    'screenshot',
    'wait',
  ]),
  path: z.string().optional(),
  value: z.string().optional(),
  key: z.string().optional(),
  method: z.string().optional(),
  body: z.unknown().optional(),
  status: z.coerce.number().int().optional(),
  contains: z.string().optional(),
  caption: z.string().optional(),
  ms: z.coerce.number().int().optional(),
  label: z.string().optional(),
  text: z.string().optional(),
  placeholder: z.string().optional(),
  role: z.string().optional(),
  name: z.string().optional(),
  testId: z.string().optional(),
  css: z.string().optional(),
});
export type QaStep = z.infer<typeof QaStep>;

export const QaPlan = z.object({
  checks: z.array(
    z.object({
      criterion: z.string(),
      title: z.string().default(''),
      steps: z.array(QaStep).default([]),
      /** Why this criterion can't be shown in a browser or over HTTP. */
      manual: z.string().optional(),
      /** With `manual`: the repo's test files that cover it. */
      tests: z.array(z.string()).optional(),
    }),
  ),
});
export type QaPlan = z.infer<typeof QaPlan>;

export interface EvidenceRunner {
  run(o: {
    runId: string;
    target: EvidenceReport['target'];
    baseUrl: string;
    plan: QaPlan;
    criteria: { id: string; text: string }[];
  }): Promise<EvidenceReport>;
}

/** The browser could not start, so there is no evidence to collect. */
export class EvidenceUnavailableError extends Error {}

const STEP_TIMEOUT_MS = 10_000;
const MAX_OUTPUT = 1500;
const VIEWPORT = { width: 1280, height: 800 };

const quote = (s: string | undefined) => `"${s ?? ''}"`;

function targetOf(s: QaStep): string {
  if (s.testId) return `test id ${quote(s.testId)}`;
  if (s.role) return `${s.role} ${quote(s.name)}`;
  if (s.label) return quote(s.label);
  if (s.placeholder) return `the ${quote(s.placeholder)} box`;
  if (s.text) return quote(s.text);
  return s.css ? `\`${s.css}\`` : 'nothing';
}

/** The step in words, as the owner reads it (the "input" side of the evidence). */
export function describeStep(s: QaStep): string {
  switch (s.do) {
    case 'goto':
      return `Open ${s.path ?? '/'}`;
    case 'click':
      return `Click ${targetOf(s)}`;
    case 'fill':
      return `Type ${quote(s.value)} into ${targetOf(s)}`;
    case 'select':
      return `Choose ${quote(s.value)} in ${targetOf(s)}`;
    case 'check':
      return `Tick ${targetOf(s)}`;
    case 'press':
      return `Press ${s.key ?? 'Enter'}`;
    case 'expectText':
      return `See ${quote(s.text)}`;
    case 'expectNoText':
      return `Don't see ${quote(s.text)}`;
    case 'expectUrl':
      return `Address contains ${quote(s.path)}`;
    case 'request': {
      const expect = [
        s.status !== undefined ? `status ${String(s.status)}` : '',
        s.contains ? `body contains ${quote(s.contains)}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      return `${(s.method ?? 'GET').toUpperCase()} ${s.path ?? '/'}${expect ? ` → expect ${expect}` : ''}`;
    }
    case 'screenshot':
      return `Screenshot${s.caption ? `: ${s.caption}` : ''}`;
    case 'wait':
      return `Wait ${String(Math.min(s.ms ?? 500, 5000))} ms`;
  }
}

function locate(page: Page, s: QaStep): Locator {
  if (s.testId) return page.getByTestId(s.testId).first();
  if (s.role) {
    const role = s.role as Parameters<Page['getByRole']>[0];
    return page.getByRole(role, s.name ? { name: s.name } : {}).first();
  }
  if (s.label) return page.getByLabel(s.label).first();
  if (s.placeholder) return page.getByPlaceholder(s.placeholder).first();
  if (s.text) return page.getByText(s.text).first();
  if (s.css) return page.locator(s.css).first();
  throw new Error('no target: give label, text, placeholder, role and name, testId or css');
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'check';

/** Runs QA plans in headless Chromium, held to the app's own origin. */
export class PlaywrightEvidence implements EvidenceRunner {
  constructor(private readonly evidenceDir: string) {}

  async run(o: Parameters<EvidenceRunner['run']>[0]): Promise<EvidenceReport> {
    const dir = join(this.evidenceDir, o.runId);
    await mkdir(dir, { recursive: true });
    let browser: Browser;
    try {
      browser = await chromium.launch({ headless: true });
    } catch (err) {
      throw new EvidenceUnavailableError(
        `Chromium could not start for QA evidence (${err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err)}). Install it with \`npx playwright-core install chromium\`.`,
      );
    }
    try {
      const checks: EvidenceCheck[] = [];
      for (const c of o.criteria) {
        const planned = o.plan.checks.filter((p) => p.criterion === c.id);
        if (planned.length === 0) {
          checks.push(notChecked(c, 'QA wrote no check for this criterion.'));
          continue;
        }
        for (const [i, p] of planned.entries()) {
          if (p.manual !== undefined || p.steps.length === 0) {
            checks.push(notChecked(c, p.manual ?? 'No steps.', p.title, p.tests));
            continue;
          }
          const name = `${o.target}-${slug(c.id)}${planned.length > 1 ? `-${String(i + 1)}` : ''}`;
          checks.push(await this.check(browser, o.baseUrl, dir, name, c, p));
        }
      }
      return { target: o.target, url: o.baseUrl, checks };
    } finally {
      await browser.close();
    }
  }

  private async check(
    browser: Browser,
    baseUrl: string,
    dir: string,
    name: string,
    c: { id: string; text: string },
    p: QaPlan['checks'][number],
  ): Promise<EvidenceCheck> {
    const origin = new URL(baseUrl).origin;
    const context = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: false });
    await holdToOrigin(context, origin);
    const page = await context.newPage();
    page.setDefaultTimeout(STEP_TIMEOUT_MS);
    const steps: EvidenceCheck['steps'] = [];
    const shots: EvidenceCheck['shots'] = [];
    let opened = false;
    let failed = false;
    const shoot = async (caption: string) => {
      const file = `${name}${shots.length ? `-${String(shots.length + 1)}` : ''}.png`;
      await writeFile(join(dir, file), await page.screenshot({ type: 'png' }));
      shots.push({ file, caption });
    };
    try {
      for (const s of p.steps) {
        const text = describeStep(s);
        try {
          const output = await this.step(page, context, origin, s);
          if (s.do === 'goto') opened = true;
          if (s.do === 'screenshot' && opened) await shoot(s.caption ?? 'Screenshot');
          steps.push({ text, ok: true, ...(output !== undefined && { output }) });
        } catch (err) {
          failed = true;
          const error = (err instanceof Error ? err.message : String(err)).split('\n')[0] ?? '';
          steps.push({ text, ok: false, error: error.slice(0, 500) });
          break;
        }
      }
      if (opened) await shoot(failed ? 'Where it failed' : 'Result').catch(() => undefined);
    } finally {
      await context.close();
    }
    return {
      criterion: c.id,
      text: c.text,
      title: p.title || c.text,
      status: failed ? 'failed' : 'passed',
      steps,
      shots,
    };
  }

  /** Do one step; returns the response text for HTTP requests. */
  private async step(
    page: Page,
    context: BrowserContext,
    origin: string,
    s: QaStep,
  ): Promise<string | undefined> {
    switch (s.do) {
      case 'goto':
        await page.goto(new URL(s.path ?? '/', origin).href, { waitUntil: 'load' });
        return;
      case 'click':
        await locate(page, s).click();
        return;
      case 'fill':
        await locate(page, s).fill(s.value ?? '');
        return;
      case 'select':
        await locate(page, s).selectOption(s.value ?? '');
        return;
      case 'check':
        await locate(page, s).check();
        return;
      case 'press':
        if (s.label || s.text || s.placeholder || s.role || s.testId || s.css) {
          await locate(page, s).press(s.key ?? 'Enter');
        } else {
          await page.keyboard.press(s.key ?? 'Enter');
        }
        return;
      case 'expectText':
        await page
          .getByText(s.text ?? '')
          .first()
          .waitFor({ state: 'visible' });
        return;
      case 'expectNoText': {
        await page.waitForTimeout(300);
        const n = await page.getByText(s.text ?? '').count();
        if (n > 0) throw new Error(`${quote(s.text)} is on the page`);
        return;
      }
      case 'expectUrl':
        await page.waitForURL((u) => u.href.includes(s.path ?? ''));
        return;
      case 'request': {
        const body =
          s.body === undefined || typeof s.body === 'string' ? s.body : JSON.stringify(s.body);
        const res = await context.request.fetch(new URL(s.path ?? '/', origin).href, {
          method: (s.method ?? 'GET').toUpperCase(),
          ...(body !== undefined && {
            data: body,
            headers: typeof s.body === 'string' ? {} : { 'content-type': 'application/json' },
          }),
          timeout: STEP_TIMEOUT_MS,
          maxRedirects: 0,
        });
        const text = await res.text();
        const output = `HTTP ${String(res.status())}\n${text.slice(0, MAX_OUTPUT)}${text.length > MAX_OUTPUT ? '…' : ''}`;
        if (s.status !== undefined && res.status() !== s.status) {
          throw new Error(
            `expected status ${String(s.status)}, got ${String(res.status())}: ${text.slice(0, 200)}`,
          );
        }
        if (s.contains !== undefined && !text.includes(s.contains)) {
          throw new Error(
            `the response does not contain ${quote(s.contains)}: ${text.slice(0, 200)}`,
          );
        }
        return output;
      }
      case 'screenshot':
        return;
      case 'wait':
        await page.waitForTimeout(Math.min(Math.max(s.ms ?? 500, 0), 5000));
        return;
    }
  }
}

function notChecked(
  c: { id: string; text: string },
  note: string,
  title?: string,
  tests: string[] = [],
): EvidenceCheck {
  return {
    criterion: c.id,
    text: c.text,
    title: title || c.text,
    status: 'not_checked',
    steps: [],
    shots: [],
    note,
    ...(tests.length > 0 && { tests }),
  };
}

const SAFE_PATH = /^(?![-/])(?!.*(?:^|\/)\.\.(?:\/|$))[\w./@+-]+$/;

/**
 * Counts a criterion QA can't show from outside as `tested` when QA named the test files that
 * cover it and each one is in the reviewed commit, unchanged since the factory's own test run
 * passed on it. Anything else stays `not_checked`, so the owner is still asked about it.
 */
export async function creditTests(
  report: EvidenceReport,
  inReviewedCode: (file: string) => Promise<boolean>,
): Promise<EvidenceReport> {
  const checks: EvidenceCheck[] = [];
  for (const c of report.checks) {
    const tests = c.tests ?? [];
    if (c.status !== 'not_checked' || tests.length === 0) {
      checks.push(c);
      continue;
    }
    const missing: string[] = [];
    for (const f of tests) {
      if (!SAFE_PATH.test(f) || !(await inReviewedCode(f))) missing.push(f);
    }
    if (missing.length === 0) {
      checks.push({ ...c, status: 'tested' });
    } else {
      const why = `The tests named for it (${missing.join(', ')}) are not in the reviewed code, so they don't count.`;
      checks.push({ ...c, note: c.note ? `${c.note} ${why}` : why });
    }
  }
  return { ...report, checks };
}

/** The app under test is untrusted: it may only load from its own origin. */
async function holdToOrigin(context: BrowserContext, origin: string): Promise<void> {
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('data:') || url.startsWith('blob:') || new URL(url).origin === origin) {
      return route.continue();
    }
    return route.abort('blockedbyclient');
  });
}

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * One greenfield run from idea to deployed app, driven only through the dashboard, with a
 * round of requested changes at the spec gate. Then the office view of the same factory.
 */
test.describe.configure({ mode: 'serial' });

const TITLE = 'E2E recipe box';
let runId = '';

type EventRow = { type: string; data: { gate?: string; decision?: string } };

async function events(request: APIRequestContext, id: string): Promise<EventRow[]> {
  const res = await request.get(`/api/runs/${id}/events`);
  expect(res.ok()).toBe(true);
  return (await res.json()) as EventRow[];
}

async function approve(page: Page, heading: string, button: string): Promise<void> {
  const panel = page.getByTestId('gate-panel');
  await expect(panel.getByText(heading)).toBeVisible({ timeout: 60_000 });
  await panel.getByRole('button', { name: button }).click();
  await expect(panel.getByText(heading)).toBeHidden({ timeout: 30_000 });
}

test('a run goes from idea to deployed app through all three gates', async ({ page, request }) => {
  await page.goto('/');
  await page.getByLabel('Title').fill(TITLE);
  await page.getByLabel('Idea').fill('A page that lists recipes.');
  await page.getByRole('button', { name: 'Start run' }).click();

  await page.waitForURL(/\/runs\/[0-9A-Z]{26}$/);
  runId = page.url().split('/').pop() ?? '';
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();

  // Spec gate: leave an inline comment and send it back.
  const panel = page.getByTestId('gate-panel');
  await expect(panel.getByText('Review the spec')).toBeVisible({ timeout: 60_000 });
  await panel
    .getByRole('button', { name: /^Comment on line / })
    .first()
    .click();
  await panel.getByRole('textbox', { name: 'Comment', exact: true }).fill('Add a search box.');
  await panel.getByRole('button', { name: 'Add comment' }).click();
  await expect(panel.getByText('1 inline comment')).toBeVisible();
  await panel.getByRole('button', { name: 'Request changes' }).click();

  // The PM reworks the spec and the gate opens again.
  await expect
    .poll(
      async () => (await events(request, runId)).filter((e) => e.type === 'gate.opened').length,
      { timeout: 60_000 },
    )
    .toBe(2);
  const decided = (await events(request, runId)).filter((e) => e.type === 'gate.decided');
  expect(decided.map((e) => e.data.decision)).toEqual(['rejected']);

  await approve(page, 'Review the spec', 'Approve');
  await approve(page, 'Review the design and tech stack', 'Approve');

  // Release gate: the preview is up before the owner approves.
  await expect(panel.getByText('Review the release')).toBeVisible({ timeout: 90_000 });
  const previewUrl = await panel.getByRole('link', { name: 'Open app' }).getAttribute('href');
  expect(previewUrl).toMatch(/^http:\/\/127\.0\.0\.1:422\d\d/);
  expect(await (await request.get(previewUrl ?? '')).text()).toContain('Hello from PixelAtelier');
  await approve(page, 'Review the release', 'Approve and deploy');

  await expect(page.getByTestId('run-stage')).toHaveText('Done', { timeout: 90_000 });

  // The dashboard lists the deployed app, and it serves the page.
  await page.goto('/');
  const app = page.getByRole('link', { name: /^http:\/\/127\.0\.0\.1:422\d\d/ });
  await expect(app).toBeVisible();
  const appUrl = await app.getAttribute('href');
  expect(await (await request.get(appUrl ?? '')).text()).toContain('Hello from PixelAtelier');
  await expect(page.getByTestId('run-row').filter({ hasText: TITLE })).toContainText('Done');
});

test('the office shows the team, a list view, and replays the finished run', async ({ page }) => {
  expect(runId).not.toBe('');
  await page.goto('/office');
  await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Nobody is working.')).toBeAttached();

  await page.getByRole('button', { name: 'List view' }).click();
  const board = page.getByTestId('office-board');
  await expect(board).toBeVisible();
  for (const role of ['PM', 'Architect', 'Engineer', 'QA', 'Reviewer', 'DevOps']) {
    await expect(board.getByText(role, { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Office view' }).click();
  await expect(page.locator('canvas')).toBeVisible();

  await page.getByLabel('Replay a finished run').selectOption({ label: TITLE });
  await expect(page.getByText('Replaying at 10×')).toBeVisible();
  await page.getByRole('button', { name: 'Back to live' }).click();
  await expect(page.getByText('Replaying at 10×')).toBeHidden();
});

test('the dashboard fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ['/', `/runs/${runId}`, '/office']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
});

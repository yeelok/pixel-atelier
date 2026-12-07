import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/**
 * One greenfield run from idea to deployed app, driven only through the office home page
 * (bottom bar, panels and the run drawer), with a round of requested changes at the spec gate.
 * Then the rest of the office and the list view of the same factory.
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

async function expectScreenshot(img: ReturnType<Page['getByRole']>): Promise<void> {
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
}

async function approve(page: Page, heading: string, button: string): Promise<void> {
  const panel = page.getByTestId('gate-panel');
  await expect(panel.getByText(heading)).toBeVisible({ timeout: 60_000 });
  await panel.getByRole('button', { name: button }).click();
  await expect(panel.getByText(heading)).toBeHidden({ timeout: 30_000 });
}

test('a run goes from idea to deployed app through all three gates', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 });
  // S opens the settings: ask the owner at every gate for this run.
  await page.keyboard.press('s');
  const settings = page.getByTestId('panel-settings');
  for (const gate of ['Spec gate', 'Design gate', 'Release gate']) {
    await settings.getByLabel(gate).selectOption({ label: 'Always ask me' });
  }
  await settings.getByRole('button', { name: 'Save' }).click();
  await expect(settings.getByText('Saved')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'New run' }).click();
  await page.getByLabel('Title').fill(TITLE);
  await page.getByLabel('Idea').fill('A page that lists recipes.');
  await page.getByRole('button', { name: 'Start run' }).click();

  // The run opens in a drawer over the office.
  await page.waitForURL(/[?&]run=[0-9A-Z]{26}$/);
  runId = new URL(page.url()).searchParams.get('run') ?? '';
  const drawer = page.getByTestId('run-drawer');
  await expect(drawer.getByRole('heading', { name: TITLE })).toBeVisible();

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
  // QA's evidence comes first, with screenshots; the code is one click away.
  const evidence = panel.getByTestId('evidence');
  await expect(evidence).toContainText('2 of 3 shown working, 1 covered by tests on the preview');
  await expect(evidence.getByRole('listitem', { name: 'AC-2: Shown working' })).toContainText(
    'HTTP 200',
  );
  await expectScreenshot(evidence.getByRole('img', { name: 'AC-1: Result' }));
  await expect(panel.getByRole('button', { name: 'Show code changes' })).toBeVisible();
  await approve(page, 'Review the release', 'Approve and deploy');

  await expect(page.getByTestId('run-stage')).toHaveText('Done', { timeout: 90_000 });
  // The final report shows QA's checks from the preview and links the deployed app; QA does
  // not check again once the app is live (S4-Q63).
  await expect(drawer.getByTestId('run-report')).toContainText(
    '2 of 3 shown working, 1 covered by tests on the preview',
  );
  await expect(
    drawer.getByTestId('run-report').getByRole('link', { name: 'Open the app' }),
  ).toHaveAttribute('href', /^http:\/\/127\.0\.0\.1:422\d\d/);

  // Close the drawer; the Projects panel shows the deployed app, and it serves the page.
  await drawer.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(drawer).toBeHidden();
  await page.getByRole('button', { name: 'Projects' }).click();
  const app = page
    .getByTestId('panel-projects')
    .getByRole('link', { name: /^http:\/\/127\.0\.0\.1:422\d\d/ });
  await expect(app).toBeVisible();
  const appUrl = await app.getAttribute('href');
  expect(await (await request.get(appUrl ?? '')).text()).toContain('Hello from PixelAtelier');
  // R toggles the runs panel.
  await page.keyboard.press('r');
  await expect(
    page.getByTestId('panel-runs').getByTestId('run-row').filter({ hasText: TITLE }),
  ).toContainText('Done');
});

test('the office shows the team, a list view, and replays the finished run', async ({ page }) => {
  expect(runId).not.toBe('');
  // The old office address now lands on the home page.
  await page.goto('/office');
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Nobody is working.')).toBeAttached();
  await expect(page.getByTestId('office-bar')).toContainText('IDLE');
  // Full screen: no header bar on the office.
  await expect(page.getByRole('banner')).toHaveCount(0);

  await page.getByRole('button', { name: 'Team' }).click();
  const team = page.getByTestId('panel-team');
  for (const role of ['PM', 'Architect', 'Engineer', 'QA', 'Reviewer', 'DevOps']) {
    await expect(team.getByText(role, { exact: true })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(team).toBeHidden();

  await page.getByRole('link', { name: 'List view' }).click();
  await page.waitForURL('**/dashboard');
  await expect(page.getByTestId('pipeline-board')).toBeVisible();
  await expect(page.getByTestId('run-row').filter({ hasText: TITLE })).toContainText('Done');
  await page.getByRole('link', { name: 'Office', exact: true }).click();
  await expect(page.locator('canvas')).toBeVisible();

  await page.getByLabel('Replay a finished run').selectOption({ label: TITLE });
  await expect(page.getByText('Replaying at 10×')).toBeVisible();
  await page.getByRole('button', { name: 'Back to live' }).click();
  await expect(page.getByText('Replaying at 10×')).toBeHidden();
});

test('projects: add one by name and start a change from it', async ({ page }) => {
  expect(runId).not.toBe('');
  await page.goto('/');
  await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 });
  // P opens the projects panel. The finished app lives only in the factory (no GitHub here).
  await page.keyboard.press('p');
  const panel = page.getByTestId('panel-projects');
  const list = panel.getByRole('list', { name: 'Projects' });
  await expect(list.getByRole('listitem').filter({ hasText: TITLE })).toContainText(
    'Kept in the factory · 1 run',
  );

  await panel.getByRole('button', { name: 'Add project' }).click();
  await panel.getByLabel('Project name').fill('E2E notes');
  await panel.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(list.getByRole('listitem').filter({ hasText: 'E2E notes' })).toContainText(
    'No code yet',
  );

  // "New run" on a project opens a change to it; one with no code yet is built from scratch.
  await panel.getByRole('button', { name: 'New run on E2E notes' }).click();
  const form = page.getByTestId('panel-new');
  await expect(form.getByRole('radio', { name: 'Change an app' })).toBeChecked();
  const app = form.getByLabel('App');
  await expect(app.locator('option:checked')).toHaveText(/^E2E notes/);
  await expect(form.getByText('no code yet, so the team builds it from scratch')).toBeVisible();
  await app.selectOption({ label: `${TITLE} · Kept in the factory` });
  await expect(form.getByText('no code yet')).toBeHidden();
  await expect(form.getByLabel('Repository')).toHaveCount(0);
  await app.selectOption({ label: 'Another repository…' });
  await expect(form.getByLabel('Repository')).toBeVisible();

  // Delete the new project again, after saying what goes and what stays.
  await page.keyboard.press('Escape');
  await page.keyboard.press('p');
  await panel.getByRole('button', { name: 'Delete E2E notes' }).click();
  const confirm = panel.getByRole('group', { name: 'Delete E2E notes?' });
  await expect(confirm).toContainText('Its runs, history, previews and evidence are removed');
  await confirm.getByRole('button', { name: 'Delete project' }).click();
  await expect(list.getByRole('listitem').filter({ hasText: 'E2E notes' })).toHaveCount(0);
});

test('a routine run passes its gates on its own and reports with evidence', async ({
  page,
  request,
}) => {
  const auto = { spec: 'auto', design: 'auto', release: 'auto' };
  expect((await request.put('/api/settings', { data: { gates: auto } })).ok()).toBe(true);
  const res = await request.post('/api/runs', {
    data: { title: 'E2E greeter', kind: 'greenfield', input: 'A page that says hello.' },
  });
  const id = ((await res.json()) as { id: string }).id;
  await expect
    .poll(
      async () => {
        const r = await request.get(`/api/runs/${id}`);
        return ((await r.json()) as { stage: string }).stage;
      },
      { timeout: 120_000 },
    )
    .toBe('done');
  const auto3 = (await events(request, id)).filter(
    (e) => e.type === 'gate.decided' && (e.data as { auto?: boolean }).auto,
  );
  expect(auto3.map((e) => e.data.gate)).toEqual(['spec', 'design', 'release']);

  await page.goto(`/runs/${id}`);
  const report = page.getByTestId('run-report');
  await expect(report).toContainText('2 of 3 shown working, 1 covered by tests on the preview');
  await expectScreenshot(report.getByRole('img', { name: 'AC-1: Result' }));
  await expect(page.getByText('Approved automatically').first()).toBeAttached();

  // The deployed app shows as running, and comes back on the same address after a relaunch.
  const run = (await (await request.get(`/api/runs/${id}`)).json()) as { projectId: string };
  await page.goto('/dashboard');
  await expect(page.getByRole('status', { name: 'E2E greeter: Running' })).toBeVisible();
  const relaunch = await request.post(`/api/projects/${run.projectId}/app/relaunch`);
  expect(relaunch.status()).toBe(202);
  await expect
    .poll(
      async () => {
        const r = await request.get(`/api/projects/${run.projectId}/app`);
        const s = (await r.json()) as { up: boolean; relaunching: boolean; url: string };
        return !s.relaunching && s.up;
      },
      { timeout: 60_000 },
    )
    .toBe(true);
});

test('the PM asks questions with pictures and the owner answers with clicks', async ({
  page,
  request,
}) => {
  // Gates are still automatic from the test above, so the answers carry the run to the end.
  const res = await request.post('/api/runs', {
    data: { title: 'E2E welcome [questions]', kind: 'greenfield', input: 'A welcome page.' },
  });
  const id = ((await res.json()) as { id: string }).id;
  await page.goto(`/runs/${id}`);
  const questions = page.getByTestId('questions');
  await expect(questions.getByText('The PM has 2 questions')).toBeVisible({ timeout: 60_000 });

  // The PM's picks come chosen; its pictures show as an image and a sandboxed page.
  const who = questions.getByRole('radiogroup', { name: 'Who sees the greeting?' });
  await expect(who.getByRole('radio', { name: /Anyone/ })).toHaveAttribute('aria-checked', 'true');
  await expectScreenshot(questions.getByRole('img', { name: 'Who gets in, for each option' }));
  const frame = questions.locator('iframe[title="Load time for each option"]');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame.contentFrame().locator('body')).not.toBeEmpty();

  await who.getByRole('radio', { name: /Members only/ }).click();
  await questions.getByLabel('Anything else?').fill('Show the date too.');
  await questions.getByRole('button', { name: 'Send answers' }).click();
  await expect(questions).toBeHidden({ timeout: 30_000 });

  await expect
    .poll(
      async () => {
        const r = await request.get(`/api/runs/${id}`);
        return ((await r.json()) as { stage: string }).stage;
      },
      { timeout: 120_000 },
    )
    .toBe('done');
  const run = (await (await request.get(`/api/runs/${id}`)).json()) as {
    questions: { answers: { id: string; choices: string[] }[]; notes: string }[];
  };
  expect(run.questions[0]?.notes).toBe('Show the date too.');
  expect(run.questions[0]?.answers).toEqual([
    { id: 'Q1', choices: ['members'] },
    { id: 'Q2', choices: ['fast'] },
  ]);
});

test('finished runs and inbox messages can be cleared', async ({ page }) => {
  await page.goto('/?panel=runs');
  const runsPanel = page.getByTestId('panel-runs');
  const rows = runsPanel.getByTestId('run-row');
  await expect(rows.first()).toBeVisible();
  await runsPanel.getByRole('button', { name: 'Clear finished' }).click();
  await expect(runsPanel.getByRole('button', { name: /^Show cleared \(\d+\)$/ })).toBeVisible();
  await expect(rows.filter({ hasText: 'Done' })).toHaveCount(0);
  await runsPanel.getByRole('button', { name: /^Show cleared/ }).click();
  await expect(rows.filter({ hasText: 'Done' }).first()).toBeVisible();

  await page.goto('/?panel=inbox');
  const inbox = page.getByTestId('panel-inbox');
  await inbox.getByRole('button', { name: 'Clear all' }).click();
  await expect(inbox.getByText('Nothing needs you right now.')).toBeVisible();
});

test('the dashboard fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ['/', '/?panel=runs', `/?run=${runId}`, `/runs/${runId}`, '/dashboard']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
  }
});

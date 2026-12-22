/**
 * Madvert Research end to end, in a real browser against the production build:
 * demo workspace -> command center -> opportunity detail (score, gates, feasibility) -> duplicate detection
 * -> competitor price observation -> voice of customer -> research brief (no provider) -> sources -> export.
 */
import { expect, test, type Page } from '@playwright/test';

const APP = process.env.E2E_APP_URL!;
const RUN = Date.now().toString(36);
const cookie = () => {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const session = { access_token: 'e2e-access-token', token_type: 'bearer', expires_in: 86400, expires_at: exp, refresh_token: 'e2e-refresh',
    user: { id: '00000000-0000-4000-8000-00000000e2e0', aud: 'authenticated', role: 'authenticated', email: 'owner@e2e.local' } };
  return 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
};
async function result(page: Page) {
  await page.waitForURL(/[?&](ok|err)=/);
  const u = new URL(page.url());
  return { ok: u.searchParams.get('ok'), err: u.searchParams.get('err') };
}
async function ok(page: Page) { expect((await result(page)).err, 'the action reported an error').toBeNull(); }

test.describe.serial('Madvert Research end to end', () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'sb-127-auth-token', value: cookie(), domain: 'localhost', path: '/', sameSite: 'Lax' }]);
    page = await context.newPage();
  });

  test('creates the fictional demo workspace', async () => {
    await page.goto(`${APP}/profit/setup`);
    if (await page.getByPlaceholder('Madvert Labs').isVisible().catch(() => false)) {
      await page.getByPlaceholder('Madvert Labs').fill(`Madvert Labs ${RUN}`);
      await page.getByPlaceholder('madvert-labs').fill(`ml-${RUN}`);
      await page.getByRole('button', { name: 'Create organization' }).click();
    }
    await page.getByPlaceholder('Earthly Elementals').fill(`Research Base ${RUN}`);
    await page.getByPlaceholder('earthly-elementals').fill(`rb-${RUN}`);
    await page.getByRole('button', { name: 'Create brand and set up books' }).click();
    await expect(page.getByRole('button', { name: 'Save opening balances' })).toBeVisible();

    await page.goto(`${APP}/research/setup`);
    await page.getByRole('button', { name: 'Create the demo workspace' }).click();
    await ok(page);
    await expect(page.getByText('FICTIONAL sample data').first()).toBeVisible();
    await expect(page.getByText('Opportunity radar')).toBeVisible();
    await expect(page.getByText('A Product by Madvert Labs').first()).toBeVisible();
  });

  test('lists opportunities with honest verdicts', async () => {
    await page.goto(`${APP}/research/opportunities`);
    await expect(page.getByText('Shilajit Honey Sticks')).toBeVisible();
    await expect(page.locator('table').getByText('Insufficient evidence').first()).toBeVisible();
    await expect(page.locator('table').getByText('Rejected').first()).toBeVisible();
  });

  test('opportunity detail explains the score and shows three feasibility scenarios', async () => {
    await page.goto(`${APP}/research/opportunities`);
    await page.getByRole('link', { name: 'Shilajit Honey Sticks' }).click();
    await expect(page.getByText('Score breakdown')).toBeVisible();
    await expect(page.getByText(/not a forecast/i).first()).toBeVisible();
    for (const s of ['Conservative', 'Base', 'Optimistic']) await expect(page.getByRole('cell', { name: s, exact: false }).first()).toBeVisible();
    await page.getByRole('link', { name: 'Validation report' }).click();
    await expect(page.getByText('Validation questions').first()).toBeVisible();
  });

  test('refuses a duplicate opportunity and accepts a new one', async () => {
    await page.goto(`${APP}/research/opportunities#new`);
    await page.locator('form:has(button:has-text("Add opportunity")) input[name="name"]').fill('shilajit honey sticks');
    await page.getByRole('button', { name: 'Add opportunity' }).click();
    expect((await result(page)).err).toMatch(/Duplicate/);
    await page.goto(`${APP}/research/opportunities#new`);
    await page.locator('form:has(button:has-text("Add opportunity")) input[name="name"]').fill(`Moringa Lip Balm ${RUN}`);
    await page.locator('textarea[name="customerProblem"]').fill('Customers ask for a small moringa product for daily use.');
    await page.getByRole('button', { name: 'Add opportunity' }).click();
    await ok(page);
    await expect(page.getByText('Insufficient evidence').first()).toBeVisible();
    await page.getByRole('button', { name: 'Move to Initial research' }).click();
    await ok(page);
    await expect(page.getByText(/Before moving to Demand validation|Set a category/).first()).toBeVisible();
  });

  test('records a competitor price change in the monitor', async () => {
    await page.goto(`${APP}/research/competitors/changes#observe`);
    await page.locator('select[name="competitorId"]').selectOption({ label: 'Summit Resin Co. (fictional)' });
    await page.locator('#observe input[name="name"]').fill('Gold Resin 30 g');
    await page.locator('#observe input[name="price"]').fill('3,999');
    await page.getByRole('button', { name: 'Record observation' }).click();
    await ok(page);
    await expect(page.getByText('List price changed').first()).toBeVisible();
  });

  test('voice of customer shows themes with the small-sample caveat', async () => {
    await page.goto(`${APP}/research/voc`);
    await expect(page.getByText(/small sample/).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Spoon / applicator' }).first()).toBeVisible();
  });

  test('a research task without a provider is saved as a brief', async () => {
    await page.goto(`${APP}/research/tasks#new`);
    await page.locator('textarea[name="objective"]').fill('Which sugar-free gummy formats are sold in Pakistan today, at what prices?');
    await page.getByRole('button', { name: 'Save research brief' }).click();
    await ok(page);
    await expect(page.getByText('Saved as a brief').first()).toBeVisible();
  });

  test('sources show real availability and nothing is connected', async () => {
    await page.goto(`${APP}/research/sources`);
    await expect(page.getByText('Limited / restricted API').first()).toBeVisible();
    await expect(page.getByText('Meta Ad Library').first()).toBeVisible();
  });

  test('exports reports', async () => {
    const res = await page.request.get(`${APP}/research/export?report=opportunities&format=csv`);
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain('Shilajit Honey Sticks');
    const pdf = await page.request.get(`${APP}/research/export?report=voc&format=pdf`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
  });

  test('every Research page renders', async () => {
    for (const p of ['alerts', 'validation', 'scorecards', 'markets', 'suppliers', 'competitors', 'ads', 'avatars', 'development', 'development?view=table', 'development?view=timeline', 'improvements', 'evidence', 'reports', 'settings']) {
      const r = await page.goto(`${APP}/research/${p}`);
      expect(r?.status(), p).toBe(200);
      await expect(page.getByText('Application error')).toHaveCount(0);
    }
  });
});

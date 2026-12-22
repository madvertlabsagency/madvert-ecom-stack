/**
 * Madvert Growth end to end, in a real browser against the production build:
 * create the demo workspace -> command center -> campaign intelligence -> propose and approve a budget change
 * -> creatives, simulator and intelligence (rules fallback, no AI key) -> report export -> /growth alias.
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
async function ok(page: Page) {
  await page.waitForURL(/[?&](ok|err)=/);
  const u = new URL(page.url());
  expect(u.searchParams.get('err'), 'the action reported an error').toBeNull();
}

test.describe.serial('Madvert Growth end to end', () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'sb-127-auth-token', value: cookie(), domain: 'localhost', path: '/', sameSite: 'Lax' }]);
    page = await context.newPage();
  });

  test('creates the demo workspace', async () => {
    await page.goto(`${APP}/profit/setup`);
    if (await page.getByPlaceholder('Madvert Labs').isVisible().catch(() => false)) {
      await page.getByPlaceholder('Madvert Labs').fill(`Madvert Labs ${RUN}`);
      await page.getByPlaceholder('madvert-labs').fill(`ml-${RUN}`);
      await page.getByRole('button', { name: 'Create organization' }).click();
    }
    await page.getByPlaceholder('Earthly Elementals').fill(`Growth Base ${RUN}`);
    await page.getByPlaceholder('earthly-elementals').fill(`gb-${RUN}`);
    await page.getByRole('button', { name: 'Create brand and set up books' }).click();
    await expect(page.getByRole('button', { name: 'Save opening balances' })).toBeVisible();

    await page.goto(`${APP}/marketing/setup`);
    await page.getByRole('button', { name: 'Create the demo workspace' }).click();
    await ok(page);
    await page.goto(`${APP}/marketing`);
    await expect(page.getByText('MER').first()).toBeVisible();
    await expect(page.getByText('Delivered ROAS').first()).toBeVisible();
    await expect(page.getByText('A Product by Madvert Labs').first()).toBeVisible();
  });

  test('classifies campaigns from real profitability', async () => {
    await page.goto(`${APP}/marketing/campaigns`);
    await expect(page.getByText('Moringa Product Launch').first()).toBeVisible();
    await expect(page.getByText('Unprofitable').first()).toBeVisible();
  });

  test('proposes a budget change and a person approves it', async () => {
    await page.goto(`${APP}/marketing/campaigns`);
    await page.getByRole('link', { name: 'Shilajit Resin Acquisition' }).click();
    await page.locator('select[name="kind"]').selectOption('budget_change');
    await page.locator('input[name="budget"]').fill('4500');
    await page.getByRole('button', { name: 'Create proposal' }).click();
    await ok(page);
    await page.goto(`${APP}/marketing/approvals`);
    await page.getByRole('button', { name: 'Approve' }).first().click();
    await ok(page);
  });

  test('shows creatives, the simulator and the rules-based assistant', async () => {
    await page.goto(`${APP}/marketing/creatives`);
    await expect(page.getByText('CR-0001').first()).toBeVisible();
    await page.goto(`${APP}/marketing/creatives/fatigue`);
    await expect(page.getByText('Confirmed').first()).toBeVisible();
    await page.goto(`${APP}/marketing/simulator`);
    await expect(page.getByText('Conservative').first()).toBeVisible();
    await page.goto(`${APP}/marketing/intelligence`);
    await page.locator('textarea[name="question"]').fill('Which campaigns should I scale?');
    await page.getByRole('button', { name: 'Ask' }).click();
    await expect(page.getByText('Built-in analysis (no AI)')).toBeVisible({ timeout: 30000 });
  });

  test('exports a report and keeps the /growth alias', async () => {
    const res = await page.request.get(`${APP}/marketing/export/weekly?format=csv`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/csv');
    await page.goto(`${APP}/growth/campaigns`);
    await expect(page).toHaveURL(/\/marketing\/campaigns/);
  });
});

/**
 * Madvert Supply end to end, in a real browser against the production build:
 * create the demo workspace -> receive a supplier shipment -> quality decision -> send the bill to Madvert Profit
 * -> planner and simulator -> report export -> ERP shell (executive dashboard, /finance alias).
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

test.describe.serial('Madvert Supply end to end', () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'sb-127-auth-token', value: cookie(), domain: 'localhost', path: '/', sameSite: 'Lax' }]);
    page = await context.newPage();
  });

  test('creates the demo workspace from a real brand', async () => {
    // A real brand to start from (the demo is always a separate brand flagged as demo).
    await page.goto(`${APP}/profit/setup`);
    if (await page.getByPlaceholder('Madvert Labs').isVisible().catch(() => false)) {
      await page.getByPlaceholder('Madvert Labs').fill(`Madvert Labs ${RUN}`);
      await page.getByPlaceholder('madvert-labs').fill(`ml-${RUN}`);
      await page.getByRole('button', { name: 'Create organization' }).click();
    }
    await page.getByPlaceholder('Earthly Elementals').fill(`Supply Base ${RUN}`);
    await page.getByPlaceholder('earthly-elementals').fill(`sb-${RUN}`);
    await page.getByRole('button', { name: 'Create brand and set up books' }).click();
    await expect(page.getByRole('button', { name: 'Save opening balances' })).toBeVisible();

    await page.goto(`${APP}/supply/setup`);
    await page.getByRole('button', { name: 'Create the demo workspace' }).click();
    await ok(page);
    await expect(page.getByText('every quantity, price, date and supplier detail is fictional').first()).toBeVisible();
    await page.goto(`${APP}/supply/inventory`);
    await expect(page.getByText('FG-SHJ-030').first()).toBeVisible();
  });

  test('receives the rest of the sticker shipment', async () => {
    await page.goto(`${APP}/supply/shipments`);
    const form = page.locator('form').filter({ hasText: 'PK-STK-001' });
    await expect(form.getByText('600 pc still in transit')).toBeVisible();
    await form.getByRole('button', { name: 'Post goods received note' }).click();
    await ok(page);
    await page.goto(`${APP}/supply/shipments`);
    await expect(page.locator('form').filter({ hasText: 'PK-STK-001' })).toHaveCount(0);
  });

  test('approves the pouches in quality hold and sends the bill to Profit', async () => {
    await page.goto(`${APP}/supply/quality`);
    const form = page.locator('form').filter({ has: page.locator('select[name="decision"]') }).first();
    await form.locator('select[name="decision"]').selectOption('approved');
    await form.getByRole('button', { name: 'Record decision' }).click();
    await ok(page);

    await page.goto(`${APP}/supply/finance`);
    await page.getByRole('button', { name: 'Send as bill' }).first().click();
    await ok(page);
  });

  test('plans replenishment and runs a what-if', async () => {
    await page.goto(`${APP}/supply/planning`);
    await expect(page.getByText('FG-SHJ-030').first()).toBeVisible();
    await page.goto(`${APP}/supply/planning?sim=1&demand=1.5&delay=10`);
    await expect(page.getByText('FG-SHJ-030').first()).toBeVisible();
  });

  test('exports reports', async () => {
    const csv = await page.request.get(`${APP}/supply/reports/inventory?format=csv`);
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain('FG-SHJ-030');
    const pdf = await page.request.get(`${APP}/supply/reports/replenishment?format=pdf`);
    expect(pdf.status()).toBe(200);
    expect((await pdf.body()).subarray(0, 4).toString()).toBe('%PDF');
  });

  test('opens on the apps screen and each app shows only its own menu', async () => {
    await page.goto(`${APP}/`);
    await expect(page).toHaveURL(/\/apps$/);
    for (const name of ['Madvert Profit', 'Madvert Supply', 'Madvert Growth', 'Madvert Engage', 'Madvert Research', 'Madvert Track']) await expect(page.getByRole('link', { name })).toBeVisible();
    await page.getByRole('link', { name: 'Madvert Profit' }).click();
    await expect(page).toHaveURL(/\/profit/);
    await expect(page.locator('[data-app="finance"]').first()).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Madvert|Supply chain|Marketing/ })).toHaveCount(0);
    await page.getByRole('link', { name: 'All apps' }).click();
    await expect(page).toHaveURL(/\/apps$/);
    await page.goto(`${APP}/logistics`);
    await expect(page).toHaveURL(/\/track$/);
  });

  test('connections explain each key and refuse a wrong one without saving it', async () => {
    await page.goto(`${APP}/connections`);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Connections' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Not connected', { exact: true })).toHaveCount(3);
    await page.getByPlaceholder('iw_…').fill('not-an-insta-key');
    await page.getByRole('button', { name: 'Connect InstaWorld' }).click();
    await expect(page.getByText('An InstaWorld API key starts with iw_.')).toBeVisible();
    await expect(page.getByText('Not connected', { exact: true })).toHaveCount(3);
    expect(await page.getByPlaceholder('iw_…').inputValue()).toBe('');
  });

  test('the ERP shell ties departments together', async () => {
    await page.goto(`${APP}/dashboard`);
    await expect(page.getByRole('heading', { name: 'Executive Command Center' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Approval center' })).toBeVisible();
    await page.goto(`${APP}/finance`);
    await expect(page).toHaveURL(/\/profit/);
    await page.goto(`${APP}/inventory`);
    await expect(page).toHaveURL(/\/supply\/inventory/);
  });
});

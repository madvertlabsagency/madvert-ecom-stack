/**
 * Madvert Engage end to end, in a real browser against the production build:
 * create the demo workspace -> command center -> customer list and Customer 360 -> record an opt-out
 * -> build a segment -> open a ticket that escalates -> review a duplicate -> export without contact details.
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

test.describe.serial('Madvert Engage end to end', () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'sb-127-auth-token', value: cookie(), domain: 'localhost', path: '/', sameSite: 'Lax' }]);
    page = await context.newPage();
  });

  test('creates the demo workspace and shows the command center', async () => {
    await page.goto(`${APP}/profit/setup`);
    if (await page.getByPlaceholder('Madvert Labs').isVisible().catch(() => false)) {
      await page.getByPlaceholder('Madvert Labs').fill(`Madvert Labs ${RUN}`);
      await page.getByPlaceholder('madvert-labs').fill(`ml-${RUN}`);
      await page.getByRole('button', { name: 'Create organization' }).click();
    }
    await page.getByPlaceholder('Earthly Elementals').fill(`Engage Base ${RUN}`);
    await page.getByPlaceholder('earthly-elementals').fill(`eb-${RUN}`);
    await page.getByRole('button', { name: 'Create brand and set up books' }).click();
    await expect(page.getByRole('button', { name: 'Save opening balances' })).toBeVisible();

    await page.goto(`${APP}/customers/setup`);
    await page.getByRole('button', { name: 'Create the demo workspace' }).click();
    await ok(page);
    await expect(page.getByRole('heading', { name: 'Customer Command Center' })).toBeVisible();
    await expect(page.getByText('Repeat purchase rate').first()).toBeVisible();
    await expect(page.getByText('Today’s priorities')).toBeVisible();
    await expect(page.getByText(/escalated ticket/).first()).toBeVisible();
    await expect(page.getByText('fictional sample data').first()).toBeVisible();
    await expect(page.getByText('A Product by Madvert Labs').first()).toBeVisible();
  });

  test('lists VIP customers and opens a Customer 360 profile', async () => {
    await page.goto(`${APP}/customers/list?view=vip`);
    await expect(page.getByRole('heading', { name: 'VIP customers' })).toBeVisible();
    await page.locator('table a[href^="/customers/profile/"]').first().click();
    await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Marketing consent' })).toBeVisible();
    await expect(page.getByText('@demo.invalid').first()).toBeVisible(); // owner may see the (non-contactable) contact details
  });

  test('records an opt-out with evidence', async () => {
    await page.locator('select[name="channel"]').selectOption('email');
    await page.locator('select[name="status"]').selectOption('withdrawn');
    await page.getByPlaceholder('e.g. WhatsApp message 12 Dec, ticket TK-0012').fill('Asked on WhatsApp to stop emails');
    await page.getByRole('button', { name: 'Record' }).click();
    await ok(page);
    await expect(page.getByText(/Suppressed for: email/)).toBeVisible();
  });

  test('builds a segment with AND/OR conditions and email consent', async () => {
    await page.goto(`${APP}/customers/segments#new`);
    await expect(page.getByText('VIP customers').first()).toBeVisible();
    await page.locator('input[name="name"]').fill(`Resin regulars ${RUN}`);
    await page.locator('select[name="channel"]').selectOption('email');
    await page.locator('select[name="g0r0field"]').selectOption('bought_sku');
    await page.locator('select[name="g0r0op"]').selectOption('includes');
    await page.locator('input[name="g0r0value"]').fill('FG-SHJ-030');
    await page.locator('select[name="g0r1field"]').selectOption('valid_orders');
    await page.locator('select[name="g0r1op"]').selectOption('gte');
    await page.locator('input[name="g0r1value"]').fill('2');
    await page.getByRole('button', { name: 'Create segment' }).click();
    await ok(page);
    await expect(page.getByText(/more match but are excluded/)).toBeVisible();
  });

  test('a health complaint in Roman Urdu escalates the ticket', async () => {
    await page.goto(`${APP}/customers/tickets#new`);
    await page.locator('input[name="orderRef"]').fill('#EE5001');
    await page.locator('input[name="subject"]').fill('Question about use');
    await page.locator('textarea[name="message"]').fill('Mujhe istemal ke baad chakkar aur ulti aa rahi hai');
    await page.getByRole('button', { name: 'Open ticket' }).click();
    await ok(page);
    await expect(page.getByText(/Escalated: /)).toBeVisible();
    await expect(page.getByText('Do not tell the customer the product is safe', { exact: false })).toBeVisible();
  });

  test('reviews the duplicate pair without merging by name', async () => {
    await page.goto(`${APP}/customers/duplicates`);
    await expect(page.getByText(/Same phone number/)).toBeVisible();
    await page.getByRole('button', { name: /^Keep CU-/ }).first().click();
    await ok(page);
    await expect(page.getByText('Merged').first()).toBeVisible();
  });

  test('exports a pseudonymous customer list', async () => {
    const res = await page.request.get(`${APP}/customers/export/customers?format=csv`);
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/CU-\d{5}/);
    expect(body).not.toContain('@demo.invalid');
    expect(body).not.toContain('+920000000');
    const pdf = await page.request.get(`${APP}/customers/export/retention?format=pdf`);
    expect(pdf.headers()['content-type']).toContain('application/pdf');
  });

  test('shows unconnected providers honestly', async () => {
    await page.goto(`${APP}/customers/integrations`);
    await expect(page.getByText('WhatsApp Business').first()).toBeVisible();
    await expect(page.getByText('Not connected').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sync now' })).toBeDisabled(); // demo is never synchronised
  });
});

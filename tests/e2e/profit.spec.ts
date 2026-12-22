/**
 * Madvert Profit end to end, in a real browser against the production build:
 * set up a brand -> opening balances -> supplier bill on credit -> product cost -> sale -> ad expense
 * -> dashboard figures -> balanced balance sheet -> PDF/Excel exports.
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

test.describe.serial('Madvert Profit end to end', () => {
  let page: Page;
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'sb-127-auth-token', value: cookie(), domain: 'localhost', path: '/', sameSite: 'Lax' }]);
    page = await context.newPage();
  });

  test('sets up a brand with opening balances', async () => {
    await page.goto(`${APP}/profit/setup`);
    if (await page.getByPlaceholder('Madvert Labs').isVisible().catch(() => false)) {
      await page.getByPlaceholder('Madvert Labs').fill(`Madvert Labs ${RUN}`);
      await page.getByPlaceholder('madvert-labs').fill(`ml-${RUN}`);
      await page.getByRole('button', { name: 'Create organization' }).click();
    }
    await page.getByPlaceholder('Earthly Elementals').fill(`Profit Demo ${RUN}`);
    await page.getByPlaceholder('earthly-elementals').fill(`pd-${RUN}`);
    await page.getByRole('button', { name: 'Create brand and set up books' }).click();
    // Wait for the new brand's page: an earlier brand without opening balances shows the same form.
    await ok(page);
    await expect(page.getByRole('button', { name: 'Save opening balances' })).toBeVisible();
    await page.getByLabel('Main bank account').fill('500000');
    await page.getByLabel('Cash in hand').fill('20000');
    await page.getByRole('button', { name: 'Save opening balances' }).click();
    await ok(page);
  });

  test('records a supplier bill on credit, a product cost, a sale and an ad expense', async () => {
    await page.goto(`${APP}/profit/expenses`);
    await page.locator('select[name="categoryId"]').selectOption({ label: 'Raw materials (stock)' });
    await page.locator('input[name="vendorName"]').fill('Hunza Minerals');
    await page.locator('input[name="amount"]').fill('300000');
    await page.locator('select[name="paymentStatus"]').selectOption('unpaid');
    await page.locator('input[name="dueDate"]').fill('2026-12-31');
    await page.locator('form#new').getByRole('button', { name: 'Save' }).click();
    await ok(page);

    await page.goto(`${APP}/profit/products`);
    await page.locator('input[name="sku"]').fill('EE-SHJ-30');
    await page.locator('input[name="name"]').fill('Shilajit Resin 30 g');
    await page.getByRole('button', { name: 'Save product' }).click();
    await ok(page);
    await page.locator('input[name="effectiveFrom"]').fill('2026-01-01');
    await page.locator('input[name="raw_material"]').fill('1200');
    await page.locator('input[name="packaging"]').fill('150');
    await page.getByRole('button', { name: 'Save cost' }).click();
    await ok(page);

    await page.goto(`${APP}/profit/sales`);
    await page.locator('select[name="product0"]').selectOption({ index: 1 });
    await page.locator('input[name="qty0"]').fill('4');
    await page.locator('input[name="price0"]').fill('3000');
    await page.locator('input[name="customerName"]').fill('Ayesha');
    await page.getByRole('button', { name: 'Record sale' }).click();
    await ok(page);
    // The same form submitted twice must not double count.
    await page.goto(`${APP}/profit/sales`);
    await page.locator('select[name="product0"]').selectOption({ index: 1 });
    await page.locator('input[name="price0"]').fill('3000');
    await page.locator('input[name="orderRef"]').fill(`#${RUN}`);
    await page.getByRole('button', { name: 'Record sale' }).click();
    await ok(page);
    await page.goto(`${APP}/profit/sales`);
    await page.locator('select[name="product0"]').selectOption({ index: 1 });
    await page.locator('input[name="price0"]').fill('3000');
    await page.locator('input[name="orderRef"]').fill(`#${RUN}`);
    await page.getByRole('button', { name: 'Record sale' }).click();
    await expect(page.getByText(/already recorded/)).toBeVisible();

    await page.goto(`${APP}/profit/expenses`);
    await page.locator('select[name="categoryId"]').selectOption({ label: 'Meta Ads' });
    await page.locator('input[name="amount"]').fill('2500');
    await page.locator('form#new').getByRole('button', { name: 'Save' }).click();
    await ok(page);
  });

  test('shows the right figures and balanced books, and exports reports', async () => {
    await page.goto(`${APP}/profit/reports?r=pnl&preset=all`);
    const pnl = await page.locator('main').innerText();
    expect(pnl).toContain('15,000.00'); // net sales: 4 x 3,000 + 3,000
    expect(pnl).toContain('6,750.00'); // product cost: 5 x 1,350
    expect(pnl).toContain('5,750.00'); // net profit: 15,000 - 6,750 - 2,500
    await page.goto(`${APP}/profit/reports?r=balance&preset=all`);
    await expect(page.getByText(/balances/i).first()).toBeVisible();
    expect(await page.locator('main').innerText()).not.toMatch(/does not balance/i);
    await page.goto(`${APP}/profit/owe`);
    await expect(page.getByRole('link', { name: 'Hunza Minerals' })).toBeVisible();
    await expect(page.getByRole('row', { name: /Hunza Minerals Rs 300,000.00 Rs 0.00 Rs 300,000.00/ })).toBeVisible();
    await page.goto(`${APP}/profit`);
    await expect(page.getByText('Books balance')).toBeVisible();
    await expect(page.getByText('Yes', { exact: true })).toBeVisible();

    for (const [fmt, type] of [['pdf', 'application/pdf'], ['xlsx', 'spreadsheetml'], ['csv', 'text/csv']] as const) {
      const r = await page.request.get(`${APP}/profit/export/pnl?format=${fmt}&preset=all`);
      expect(r.status()).toBe(200);
      expect(r.headers()['content-type']).toContain(type);
    }
  });
});

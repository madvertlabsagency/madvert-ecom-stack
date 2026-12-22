import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import crypto from 'node:crypto';

/**
 * Definition-of-done walk-through in a real browser:
 * admin login -> create organization + brand -> brand details -> connect + verify Shopify store ->
 * Shopify webhook creates an order with two parcels -> customer looks it up on the storefront tracking page
 * (real theme files) -> secure link (token stripped before analytics) -> staff adds an event -> customer sees it.
 */
const APP = 'http://localhost:3100';
const STORE = 'http://localhost:3200';
const SHOP = 'ee-e2e.myshopify.com';
const SECRET = 'e2e-shopify-secret';
const RUN = Date.now().toString(36);
const ORDER_NO = 7000 + Math.floor(Math.random() * 2000);

function sessionCookie() {
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const session = { access_token: 'e2e-access-token', token_type: 'bearer', expires_in: 86400, expires_at: exp, refresh_token: 'e2e-refresh',
    user: { id: '00000000-0000-4000-8000-00000000e2e0', aud: 'authenticated', role: 'authenticated', email: 'owner@e2e.local' } };
  return 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
}
async function signIn(context: BrowserContext) {
  await context.addCookies([{ name: 'sb-127-auth-token', value: sessionCookie(), domain: 'localhost', path: '/', sameSite: 'Lax' }]);
}
async function webhook(topic: string, body: unknown) {
  const raw = JSON.stringify(body);
  const hmac = crypto.createHmac('sha256', SECRET).update(raw).digest('base64');
  const r = await fetch(`${APP}/api/webhooks/shopify`, { method: 'POST', body: raw, headers: {
    'Content-Type': 'application/json', 'X-Shopify-Topic': topic, 'X-Shopify-Shop-Domain': SHOP,
    'X-Shopify-Webhook-Id': crypto.randomUUID(), 'X-Shopify-Hmac-Sha256': hmac } });
  return r;
}
async function runJobs() {
  const r = await fetch(`${APP}/api/jobs/run`, { method: 'POST', headers: { Authorization: 'Bearer e2e-cron-secret-0123456789abcdef' } });
  expect(r.status).toBe(200);
}
const toHarness = (link: string) => link.replace(/^https:\/\/[^/]+/, STORE);

test.describe.serial('Madvert Track end to end', () => {
  let page: Page;
  let shipmentPath = '';

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await signIn(context);
    page = await context.newPage();
  });

  test('signed-out visitors are sent to login; bad webhooks are rejected', async ({ browser }) => {
    const anon = await browser.newPage();
    await anon.goto(`${APP}/shipments`);
    await expect(anon).toHaveURL(/\/login/);
    await anon.close();
    const bad = await fetch(`${APP}/api/webhooks/shopify`, { method: 'POST', body: '{}', headers: { 'X-Shopify-Hmac-Sha256': 'nope', 'X-Shopify-Webhook-Id': 'x' } });
    expect(bad.status).toBe(401);
    const unsigned = await fetch(`${APP}/api/proxy/lookup?shop=${SHOP}`, { method: 'POST', body: '{}' });
    expect(unsigned.status).toBe(401);
  });

  test('platform admin creates the organization and brand', async () => {
    await page.goto(`${APP}/brands`);
    await page.getByPlaceholder('Madvert Labs').fill(`Madvert Labs ${RUN}`);
    await page.getByPlaceholder('madvert-labs').fill(`madvert-${RUN}`);
    await page.getByRole('button', { name: 'Create organization' }).click();
    await expect(page).toHaveURL(/\/setup/);
    await page.goto(`${APP}/brands`);
    await page.getByPlaceholder('Earthly Elementals').fill('Earthly Elementals');
    await page.getByPlaceholder('earthly-elementals').fill(`ee-${RUN}`);
    await page.getByRole('button', { name: 'Create brand' }).click();
    await expect(page).toHaveURL(/\/setup/);
    await expect(page.getByText('Step 2: Create brand')).toBeVisible();

    await page.goto(`${APP}/brands`);
    await page.locator('input[name="tracking_page_url"]').fill('https://earthlyelementals.pk/pages/tracking');
    await page.locator('input[name="support_phone"]').fill('+92 300 0000000');
    await page.locator('input[name="support_email"]').fill('support@example.com');
    await page.getByRole('button', { name: 'Save brand' }).click();
    await expect(page.locator('input[name="tracking_page_url"]')).toHaveValue('https://earthlyelementals.pk/pages/tracking');
  });

  test('connects the Shopify store and verifies it with a live (mock) API call', async () => {
    await page.goto(`${APP}/integrations/shopify`);
    await page.locator('input[name="shop_domain"]').fill(SHOP);
    await page.getByRole('button', { name: 'Add store' }).click();
    await expect(page.getByText(SHOP).first()).toBeVisible();
    await page.getByRole('button', { name: 'Verify connection' }).click();
    await expect(page.getByText(/Connected to Earthly Elementals/).first()).toBeVisible();
  });

  test('a Shopify order webhook creates the order and both parcels', async () => {
    const order = {
      id: 880000 + ORDER_NO, name: `#${ORDER_NO}`, email: 'sana@example.com', phone: '+923211234567',
      created_at: new Date(Date.now() - 2 * 86400_000).toISOString(), updated_at: new Date().toISOString(),
      financial_status: 'pending', fulfillment_status: 'partial', currency: 'PKR', total_price: '6498.00',
      payment_gateway_names: ['Cash on Delivery (COD)'], customer: { id: 4242, first_name: 'Sana' },
      shipping_address: { first_name: 'Sana', city: 'Lahore', province: 'Punjab', country_code: 'PK', phone: '03211234567', address1: '42 Hidden Lane' },
      line_items: [
        { id: 1, product_id: 9001, variant_id: 9101, title: 'Pure Himalayan Shilajit Resin', variant_title: '30 g', quantity: 1 },
        { id: 2, product_id: 9002, variant_id: 9102, title: 'Shilajit Gummies', variant_title: null, quantity: 2 },
      ],
      fulfillments: [
        { id: 61, status: 'success', shipment_status: 'in_transit', tracking_company: 'PostEx', tracking_number: `PX${ORDER_NO}`, tracking_url: 'https://courier.example/px', created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        { id: 62, status: 'success', shipment_status: null, tracking_company: 'Leopards Courier', tracking_number: `LP${ORDER_NO}`, tracking_url: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
      ],
    };
    expect((await webhook('orders/create', order)).status).toBe(200);
    await runJobs();
    // The webhook route also starts a worker after responding; whichever claims the job, wait for it to finish.
    await expect(async () => {
      await page.goto(`${APP}/shipments?q=${ORDER_NO}`);
      await expect(page.getByText(`PX${ORDER_NO}`)).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText(`LP${ORDER_NO}`)).toBeVisible();
    await page.getByRole('row').filter({ hasText: `PX${ORDER_NO}` }).getByRole('link', { name: `#${ORDER_NO}` }).click();
    await expect(page).toHaveURL(/\/shipments\/[0-9a-f-]{36}/);
    shipmentPath = new URL(page.url()).pathname;
  });

  test('customer finds the order with order number + phone; no personal data is shown', async ({ browser }) => {
    const shopper = await browser.newPage();
    const api: string[] = [];
    shopper.on('response', async (r) => { if (r.url().includes('/apps/track/')) api.push(await r.text()); });
    await shopper.goto(`${STORE}/pages/tracking`);
    await expect(shopper.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');

    await shopper.getByLabel('Order number').fill(`#${ORDER_NO}`);
    await shopper.getByLabel('Email or phone number').fill('0321 999 9999');
    await shopper.getByRole('button', { name: 'Track order' }).click();
    await expect(shopper.getByRole('alert')).toContainText("couldn't find an order");

    await shopper.getByLabel('Email or phone number').fill('0321 1234567');
    await shopper.getByRole('button', { name: 'Track order' }).click();
    await expect(shopper.getByText(`Order #${ORDER_NO}`)).toBeVisible();
    await expect(shopper.locator('.tracking-parcel')).toHaveCount(2);
    await expect(shopper.getByText('Parcel 1 of 2')).toBeVisible();
    await expect(shopper.getByText(`PX${ORDER_NO}`)).toBeVisible();
    const px = shopper.locator('.tracking-parcel').filter({ hasText: `PX${ORDER_NO}` });
    await expect(px.locator('.tracking-steps__step.is-current')).toContainText('Dispatched');
    await expect(px.locator('.tracking-parcel__status')).toHaveText('In transit');
    await expect(shopper.getByRole('link', { name: "Open on courier's site" }).first()).toHaveAttribute('href', 'https://courier.example/px');
    await expect(shopper.getByText('Recommended for this order')).toBeVisible();
    const all = api.join('\n') + (await shopper.content());
    for (const pii of ['Hidden Lane', 'sana@example.com', '03211234567', '+923211234567', 'Lahore']) expect(all).not.toContain(pii);
    await shopper.close();
  });

  test('secure link: token is removed from the URL before analytics run, and the view loads', async ({ browser }) => {
    await page.goto(`${APP}${shipmentPath}`);
    const link = (await page.locator('p.font-mono').first().textContent())!.trim();
    expect(link).toMatch(/^https:\/\/earthlyelementals\.pk\/pages\/tracking#t=[A-Za-z0-9_-]{43}$/);
    const shopper = await browser.newPage();
    await shopper.goto(toHarness(link));
    await expect(shopper.getByText(`Order #${ORDER_NO}`)).toBeVisible();
    expect(shopper.url()).toBe(`${STORE}/pages/tracking`);
    const seen = await shopper.evaluate(() => (window as unknown as { __analyticsUrl: string }).__analyticsUrl);
    expect(seen).toBe(`${STORE}/pages/tracking`);

    // Staff adds a courier update; the customer's page reflects it on reload (token kept in sessionStorage only).
    await page.locator('select[name="status"]').selectOption('out_for_delivery');
    await page.locator('input[name="description"]').fill('Rider assigned');
    await page.locator('input[name="location"]').fill('Lahore hub');
    await page.getByRole('button', { name: 'Save event' }).click();
    await expect(page.getByText('Rider assigned')).toBeVisible();
    await shopper.reload();
    const parcel = shopper.locator('.tracking-parcel').filter({ hasText: `PX${ORDER_NO}` });
    await expect(parcel.locator('.tracking-parcel__status')).toHaveText('Out for delivery');
    await parcel.getByText('Tracking history').click();
    await expect(parcel.getByText('Rider assigned')).toBeVisible();
    await expect(parcel.getByText(/Lahore hub/)).toBeVisible();

    // A wrong or revoked token never falls back to data.
    const bad = await browser.newPage();
    await bad.goto(`${STORE}/pages/tracking#t=${'A'.repeat(43)}`);
    await expect(bad.getByRole('alert')).toContainText('expired or isn');
    await bad.close();
    await shopper.close();
  });

  test('tracking page fits a phone screen', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await p.goto(`${STORE}/pages/tracking`);
    await p.getByLabel('Order number').fill(`${ORDER_NO}`);
    await p.getByLabel('Email or phone number').fill('sana@example.com');
    await p.getByRole('button', { name: 'Track order' }).click();
    await expect(p.locator('.tracking-parcel')).toHaveCount(2);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await p.screenshot({ path: 'test-results/tracking-mobile.png', fullPage: true });
    await ctx.close();
  });

  test('dashboard reflects real data', async () => {
    await page.goto(`${APP}/track`);
    await expect(page.getByText(/Out for delivery/i).first()).toBeVisible();
    await page.goto(`${APP}/audit`);
    for (const a of ['organization.created', 'brand.created', 'store.verified', 'shipment.event_added', 'tracking.lookup_failed']) await expect(page.getByText(a).first()).toBeVisible();
  });
});

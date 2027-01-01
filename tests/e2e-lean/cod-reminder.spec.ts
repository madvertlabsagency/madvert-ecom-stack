import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { Liquid } from 'liquidjs';

/** What the COD form tells Klaviyo about a customer who leaves (docs/COD_FORM.md). Runs on a page built here; nothing leaves the browser. */
const DIR = 'storefront/cod-form/', RESIN = '50959010431138', PAGE = 'http://store.test/products/resin';
const CODES: Record<string, object> = {
  SHILAJIT10: { ok: true, code: 'SHILAJIT10', bp: 1000, products: ['1'] }, MAIL500: { ok: true, code: 'MAIL500', amountMinor: 50000, each: false, products: null }, USED: { ok: true, code: 'USED', amountMinor: 90000, each: false, products: null },
};
async function open(page: Page, opt: { known?: boolean; list?: string; query?: string } = {}) {
  const sent: string[] = [];
  const e = new Liquid();
  e.registerFilter('asset_url', (f) => `/a/${f}`); e.registerFilter('image_url', (v) => v); e.registerFilter('json', (v) => JSON.stringify(v));
  const src = fs.readFileSync(`${DIR}cod-form.liquid`, 'utf8').replace(/{% doc %}[\s\S]*?{% enddoc %}/, '');
  const product = { id: 1, handle: 'shilajit-resin-30g', title: 'Resin', has_only_default_variant: true, featured_image: '//x/i.jpg', variants: [{ id: RESIN, price: 399900, available: true }] };
  const form = await e.parseAndRender(src, { shop: { name: 'EE' }, routes: { root_url: '/' }, collections: { all: { products: [product] } },
    settings: { cod_form_title: 'COD', cod_form_button: 'Confirm order', cod_form_klaviyo_site: 'SITE', cod_form_klaviyo_list: opt.list ?? 'LIST', cod_form_optin: 'Email me a reminder' } });
  await page.exposeFunction('sent', (s: string) => { sent.push(s); });
  await page.route('**/*', (r) => {
    const u = new URL(r.request().url()), f = u.pathname.split('/').pop()!;
    if (u.pathname === '/products/resin') return r.fulfill({ contentType: 'text/html', body: `<script>window.Shopify={analytics:{publish:(n,d)=>{window.ga=[n,d]}}};window.klaviyo={track:(n,d)=>sent('track '+n+' '+(d.checkout_url||d.$event_id)),identify:(d,cb)=>{sent('identify '+d.email);cb()},isIdentified:(cb)=>cb(${Boolean(opt.known)})}</script>
      <form><input type="hidden" name="id" value="${RESIN}"><button data-buy-now>Buy now</button></form>${form}` });
    if (u.pathname.startsWith('/a/') && /\.(js|css)$/.test(f)) return r.fulfill({ path: DIR + f, contentType: f.endsWith('css') ? 'text/css' : 'text/javascript' });
    if (u.pathname === '/client/subscriptions') { if (r.request().method() === 'POST') sent.push(`subscribe ${r.request().postDataJSON().data.attributes.profile.data.attributes.email}`);
      return r.fulfill({ status: 202, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }); }
    if (u.pathname.endsWith('/cod/start')) return r.fulfill({ json: { ok: true, ticket: 't', codeOnOffers: true, offers: { [RESIN]: [{ q: 2, bp: 1000 }, { q: 3, bp: 1500 }] } } });
    if (u.pathname.endsWith('/cod/code')) return r.fulfill({ json: CODES[r.request().postDataJSON().code] ?? { ok: false, error: 'code_invalid' } });
    if (u.pathname.endsWith('/cod/order')) { const b = r.request().postDataJSON(); sent.push(`order ${b.code} ${b.expectedTotalMinor}`);
      return r.fulfill({ json: b.code === 'USED' ? { ok: false, error: 'code_used' } : { ok: true, order: { number: '#1', totalMinor: b.expectedTotalMinor, total: '1', currency: 'PKR', eventId: 'cod_1', trackToken: 't' } } }); }
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(PAGE + (opt.query ?? ''));
  if (!opt.query) await page.getByRole('button', { name: 'Buy now' }).click();
  await expect(page.locator('#CodForm')).toBeVisible();
  return { sent, close: async () => { await page.getByRole('button', { name: 'Close' }).click(); await page.waitForTimeout(200); } };
}
const url = (q: number) => `${PAGE}?cod=${RESIN}:${q}`;

test('an email typed without the tick stays in the form', async ({ page }) => {
  const f = await open(page);
  await page.getByLabel('Email', { exact: true }).fill('sana@example.com');
  await expect(page.getByLabel('Email me a reminder')).not.toBeChecked();
  await f.close();
  expect(f.sent).toEqual([]);
});
test('with the tick: consent and one event', async ({ page }) => {
  const f = await open(page);
  await page.getByLabel('Email', { exact: true }).fill('sana@example.com');
  await page.getByLabel('Email me a reminder').check();
  await f.close();
  await page.getByRole('button', { name: 'Buy now' }).click(); await f.close();
  expect([...f.sent].sort()).toEqual(['identify sana@example.com', 'subscribe sana@example.com', `track Started COD Order ${url(1)}`]);
});
test('a visitor Klaviyo already knows: event only, with the chosen pack', async ({ page }) => {
  const f = await open(page, { known: true });
  await page.locator('.cod__pack').nth(1).click();
  await f.close();
  expect(f.sent).toEqual([`track Started COD Order ${url(2)}`]);
});
async function order(page: Page) {
  for (const [l, v] of [['First name', 'Sana'], ['Last name', 'Khan'], ['Mobile number', '0300 1234567'], ['Email', 'sana@example.com'], ['Full home address', 'House 1, Street 2, Model Town'], ['City', 'Lahore']] as const) await page.getByLabel(l, { exact: true }).fill(v);
  await page.getByRole('button', { name: /Confirm order/ }).click();
}
test('the emailed code is used without typing, and the code that takes more off wins for each pack', async ({ page }) => {
  await open(page, { query: `?cod=${RESIN}:1&discount=mail500` });
  const total = page.locator('[data-cod-total]'), applied = page.locator('[data-cod-applied-text]');
  await expect(total).toHaveText('Rs 3,499');
  await page.locator('[data-cod-code]').fill('SHILAJIT10'); await page.locator('[data-cod-apply]').click();
  await expect(page.locator('[data-cod-code-msg]')).toContainText('MAIL500 already takes the same or more off');
  await page.locator('.cod__pack').nth(1).click();
  await expect(applied).toHaveText('SHILAJIT10 applied'); await expect(total).toHaveText('Rs 6,478.20');
  await page.locator('[data-cod-remove]').click();
  await expect(total).toHaveText('Rs 7,198');
});
test('a refused code gives way to the next one, and a finished order stops the reminders', async ({ page }) => {
  const f = await open(page, { known: true, query: `?cod=${RESIN}:1&discount=USED` });
  await expect(page.locator('[data-cod-total]')).toHaveText('Rs 3,099');
  await page.locator('[data-cod-code]').fill('SHILAJIT10'); await page.locator('[data-cod-apply]').click();
  await expect(page.locator('[data-cod-code-msg]')).toContainText('USED already');
  await order(page);
  await expect(page.locator('[data-cod-alert]')).toContainText('Rs 3,599.10');
  await page.getByRole('button', { name: /Confirm order/ }).click();
  await expect(page.locator('[data-cod-done]')).toBeVisible();
  expect(f.sent).toEqual(['order USED 309900', 'order SHILAJIT10 359910', 'track Completed COD Order cod_1']);
  // Google Analytics, through the store's custom pixel: the order with the code it used, no personal data
  expect(await page.evaluate(() => (window as unknown as { ga: unknown }).ga)).toEqual(['ee_cod_purchase', { transaction_id: '#1', value: 3599.1, currency: 'PKR', coupon: 'SHILAJIT10', items: [{ item_id: RESIN, item_name: 'Resin', quantity: 1 }] }]);
});
test('an order from a visitor Klaviyo does not know sends nothing', async ({ page }) => {
  const f = await open(page);
  await order(page);
  await expect(page.locator('[data-cod-done]')).toBeVisible();
  expect(f.sent).toEqual(['order undefined 399900']);
});
test('no list id: no box and nothing sent; the email link reopens the pack', async ({ page }) => {
  const f = await open(page, { known: true, list: '', query: `?cod=${RESIN}:3` });
  await expect(page.locator('[data-cod-optin]')).toHaveCount(0);
  await expect(page.locator('[name="pack"]:checked')).toHaveValue('3');
  await f.close();
  expect(f.sent).toEqual([]);
});

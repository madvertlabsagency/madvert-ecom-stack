import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { Liquid } from 'liquidjs';

/** What the COD form tells Klaviyo about a customer who leaves (docs/COD_FORM.md). Runs on a page built here; nothing leaves the browser. */
const DIR = 'storefront/cod-form/', RESIN = '50959010431138', PAGE = 'http://store.test/products/resin';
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
    if (u.pathname === '/products/resin') return r.fulfill({ contentType: 'text/html', body: `<script>window.klaviyo={track:(n,d)=>sent('track '+n+' '+d.checkout_url),identify:(d,cb)=>{sent('identify '+d.email);cb()},isIdentified:(cb)=>cb(${Boolean(opt.known)})}</script>
      <form><input type="hidden" name="id" value="${RESIN}"><button data-buy-now>Buy now</button></form>${form}` });
    if (u.pathname.startsWith('/a/') && /\.(js|css)$/.test(f)) return r.fulfill({ path: DIR + f, contentType: f.endsWith('css') ? 'text/css' : 'text/javascript' });
    if (u.pathname === '/client/subscriptions') { if (r.request().method() === 'POST') sent.push(`subscribe ${r.request().postDataJSON().data.attributes.profile.data.attributes.email}`);
      return r.fulfill({ status: 202, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }); }
    if (u.pathname.endsWith('/cod/start')) return r.fulfill({ json: { ok: true, ticket: 't' } });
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
test('no list id: no box and nothing sent; the email link reopens the pack', async ({ page }) => {
  const f = await open(page, { known: true, list: '', query: `?cod=${RESIN}:3` });
  await expect(page.locator('[data-cod-optin]')).toHaveCount(0);
  await expect(page.locator('[name="pack"]:checked')).toHaveValue('3');
  await f.close();
  expect(f.sent).toEqual([]);
});

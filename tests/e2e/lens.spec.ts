/**
 * Madvert Lens end to end: set up a brand, create a collector key, send competitor and own ads, then use the reports.
 * LENS_SHOTS=<folder> also saves screenshots; LENS_FILES=<motion results, comma separated> shows real public ads instead.
 */
import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

const APP = process.env.E2E_APP_URL!, RUN = Date.now().toString(36), SHOTS = process.env.LENS_SHOTS;
const today = new Date().toISOString().slice(0, 10), ago = (n: number) => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10);
const cookie = 'base64-' + Buffer.from(JSON.stringify({ access_token: 'e2e-access-token', token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'e2e-refresh',
  user: { id: '00000000-0000-4000-8000-00000000e2e0', aud: 'authenticated', role: 'authenticated', email: 'owner@e2e.local' } })).toString('base64url');
async function ok(page: Page) { await page.waitForURL(/[?&](ok|err)=/); expect(new URL(page.url()).searchParams.get('err')).toBeNull(); }

test.describe.serial('Madvert Lens', () => {
  let page: Page, key = '';
  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, });
    await c.addCookies([{ name: 'sb-127-auth-token', value: cookie, domain: 'localhost', path: '/', sameSite: 'Lax' }]);
    page = await c.newPage(); page.setDefaultTimeout(10_000);
    // The ad pictures live on other sites; the test never loads them.
    await c.route(/^https:\/\//, (r) => (r.request().resourceType() === 'image' ? r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="hsl(${r.request().url().length * 47 + r.request().url().charCodeAt(r.request().url().length - 8) * 31} 45% 62%)"/><circle cx="200" cy="230" r="110" fill="#fff" opacity=".5"/></svg>` }) : r.abort()));
  });
  const shot = async (name: string, full = false) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); } };

  test('sets up a brand and creates a key that is shown once', async () => {
    await page.goto(`${APP}/profit/setup`);
    if (await page.getByPlaceholder('Madvert Labs').isVisible().catch(() => false)) {
      await page.getByPlaceholder('Madvert Labs').fill(`Madvert Labs ${RUN}`); await page.getByPlaceholder('madvert-labs').fill(`ml-${RUN}`);
      await page.getByRole('button', { name: 'Create organization' }).click();
    }
    await page.getByPlaceholder('Earthly Elementals').fill(`Lens Base ${RUN}`); await page.getByPlaceholder('earthly-elementals').fill(`lb-${RUN}`);
    await page.getByRole('button', { name: 'Create brand and set up books' }).click();
    await expect(page.getByRole('button', { name: 'Save opening balances' })).toBeVisible();
    await page.goto(`${APP}/marketing/setup`);
    await page.getByRole('button', { name: /workspace|Growth/ }).first().click(); await ok(page);
    await page.goto(`${APP}/lens`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.goto(`${APP}/lens/settings`);
    await page.getByLabel('Name of the new key').fill('E2E'); await page.getByRole('button', { name: 'Create key' }).click(); await ok(page);
    key = (await page.locator('code').innerText()).trim();
    expect(key).toMatch(/^lens_/); expect(page.url()).not.toContain(key);
  });

  test('accepts ads with the key and refuses them without it', async ({ request }) => {
    const send = (data: object, k = key) => request.post(`${APP}/api/lens/ingest`, { headers: { authorization: `Bearer ${k}` }, data });
    const ads = Array.from({ length: 12 }, (_, i) => ({ id: `90000${i}`, format: i % 2 ? 'video' : 'image', status: i < 8 ? 'active' : 'inactive', launchedOn: ago(i < 3 ? 45 : i * 3), pausedOn: i < 8 ? null : ago(i), rank: i + 1, headline: i === 4 ? 'Probiotic for your gut' : `Calm focus ${i}`, text: i === 4 ? 'Gut and digestion support' : i < 4 ? 'Feeling tired again?' : `Pure formula ${i}`, landingUrl: 'https://rival.pk/products/calm-focus' }));
    const body = { kind: 'competitor', source: 'e2e', asOf: today, competitor: { pageId: '12345678', name: 'Rival Store' }, ads };
    expect((await send(body, 'lens_wrong')).status()).toBe(401);
    expect((await send({ kind: 'competitor' })).status()).toBe(400);
    if (process.env.LENS_FILES) console.log(execFileSync('node', ['scripts/lens-motion.mjs', APP, today, ...process.env.LENS_FILES.split(',')], { env: { ...process.env, LENS_KEY: key } }).toString());
    else expect(await (await send(body)).json()).toMatchObject({ ok: true, ads: 12 });
    const rows = Array.from({ length: 6 }, (_, a) => [1, 2, 9].map((d) => ({ day: ago(d), campaignId: 'c1', campaignName: 'Sales', adSetId: 's1', adSetName: 'Broad', adId: `70${a}`, adName: `Energy ${a} | Question | Video`, spend: String(400 + a * 90), impressions: 3000 + a * 400, linkClicks: 30 + a * 9, views3s: 700 + a * 200, thruplays: 150 + a * 30, purchases: a % 3, purchaseValue: String((a % 3) * 2500) }))).flat();
    const own = await send({ kind: 'own', source: 'e2e', account: { id: '5550001', name: 'My account', currency: 'PKR' }, rows, creatives: rows.filter((_, i) => i % 3 === 0).map((r, i) => ({ adId: r.adId, creativeId: `cr${i}`, format: 'video', headline: `Headline ${i}`, body: i % 2 ? 'FDA approved focus formula' : 'Tired by noon? Free delivery', landingUrl: 'https://shop.pk/products/focus' })) });
    expect(own.status(), await own.text()).toBe(200);
  });

  test('shows likely winners, test dates, boards and a brief', async () => {
    await page.goto(`${APP}/lens`); await shot('home', true);
    await expect(page.getByRole('heading', { name: 'Likely winners' })).toBeVisible();
    await page.goto(`${APP}/lens/discover?tier=winner`); await shot('discover');
    await page.getByText('Add filter').or(page.getByText(/Filters \(/)).first().click(); await expect(page.getByLabel('Ran at least')).toBeVisible(); await shot('filter');
    await page.goto(`${APP}/lens/competitors`); await shot('brands');
    await page.locator('article a').first().click(); await expect(page.getByText('Median life in days')).toBeVisible();
    const brand = page.url(); await shot('brand');
    for (const [tab, text] of [['concepts', 'Repeated messages'], ['timeline', 'When each ad was tested'], ['breakdown', 'Launches by month']]) { await page.goto(`${brand}?tab=${tab}`); await expect(page.getByText(text!)).toBeVisible(); await shot(`brand-${tab}`, true); }
    await page.goto(`${APP}/lens/discover?tier=winner`); await page.locator('article a').first().click();
    await expect(page.getByText('Test started')).toBeVisible(); await shot('ad', true);
    await page.getByLabel('Or a new board').fill('Ideas'); await page.getByRole('button', { name: 'Save to board' }).click(); await ok(page);
    await page.getByRole('button', { name: 'Make our own version' }).click(); await expect(page.getByText(/^Brief created/)).toBeVisible();
    await page.goto(`${APP}/marketing/briefs`); await expect(page.getByText(/Original ad:/).first()).toBeVisible();
    await page.goto(`${APP}/lens/boards`); await page.getByText('Ideas').click(); await expect(page.getByRole('button', { name: 'Remove' })).toBeVisible();
    await page.goto(`${APP}/lens/gaps`); await shot('gaps', true); await expect(page.getByText('Not used').first()).toBeVisible();
  });

  test('reports own creatives, saves a report and exports it', async () => {
    await page.goto(`${APP}/lens/creatives`); await expect(page.locator('article')).toHaveCount(6); await shot('creatives', true);
    for (const v of ['chart', 'table']) { await page.goto(`${APP}/lens/creatives?v=${v}&p=7`); await expect(page.getByText('Energy 5').first()).toBeVisible(); await shot(`creatives-${v}`, true); }
    await page.getByText('Save report').click(); await page.getByLabel('Report name').fill('Table view'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await ok(page);
    await page.goto(`${APP}/lens/reports`); await page.getByRole('link', { name: 'Table view' }).click(); await expect(page).toHaveURL(/v=table/);
    await page.goto(`${APP}/lens/creatives`); await page.locator('article a').nth(1).click(); await expect(page.getByText('Day by day')).toBeVisible(); await shot('creative', true);
    for (const p of ['launches', 'leaderboard', 'compare?g=part2', 'settings']) { await page.goto(`${APP}/lens/${p}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await shot(p.replace(/\W/g, '-'), true); }
    const csv = await page.request.get(`${APP}/lens/export?kind=own`); expect(csv.headers()['content-type']).toContain('text/csv'); expect(await csv.text()).toContain('Energy 5');
  });

  test('fits a phone and dark mode', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const wide: string[] = [];
    for (const p of ['', '/creatives', '/creatives?v=table', '/launches', '/leaderboard', '/compare', '/discover', '/competitors', '/gaps', '/boards', '/reports', '/settings']) {
      await page.goto(`${APP}/lens${p}`); await shot(`m${p.replace(/\W/g, '-')}`);
      if (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) > 1) wide.push(p);
    }
    expect(wide).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => localStorage.setItem('mt-theme', 'dark'));
    await page.goto(`${APP}/lens`); await shot('dark-home', true); await page.goto(`${APP}/lens/discover`); await shot('dark-discover');
  });
});

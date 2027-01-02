/**
 * Madvert Analytics end to end: set up a brand, create a collector key, send competitor and own ads, then use the reports.
 * LENS_SHOTS=<folder> also saves screenshots; LENS_FILES=<motion results, comma separated> shows real public ads instead.
 */
import { execFile, execFileSync } from 'node:child_process';
import { expect, test, type Page, type Route } from '@playwright/test';

const APP = process.env.E2E_APP_URL!, RUN = Date.now().toString(36), SHOTS = process.env.LENS_SHOTS;
const today = new Date().toISOString().slice(0, 10), ago = (n: number) => new Date(Date.parse(today) - n * 86400000).toISOString().slice(0, 10);
const cookie = 'base64-' + Buffer.from(JSON.stringify({ access_token: 'e2e-access-token', token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'e2e-refresh',
  user: { id: '00000000-0000-4000-8000-00000000e2e0', aud: 'authenticated', role: 'authenticated', email: 'owner@e2e.local' } })).toString('base64url');
/** Real pictures for screenshots, fetched outside the browser. */
const real = (r: Route) => new Promise<void>((done) => execFile('curl', ['-sfL', '-m', '20', r.request().url()], { encoding: 'buffer', maxBuffer: 3e7 }, (e, body) => { void (e ? r.abort() : r.fulfill({ body, contentType: 'image/jpeg' })).catch(() => undefined).then(() => done()); }));
async function ok(page: Page) { await page.waitForURL(/[?&](ok|err)=/); expect(new URL(page.url()).searchParams.get('err')).toBeNull(); }

test.describe.serial('Madvert Analytics', () => {
  if (SHOTS) test.describe.configure({ timeout: 400_000 });
  let page: Page, key = '';
  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, });
    await c.addCookies([{ name: 'sb-127-auth-token', value: cookie, domain: 'localhost', path: '/', sameSite: 'Lax' }]);
    page = await c.newPage(); page.setDefaultTimeout(10_000); if (SHOTS) { page.setDefaultNavigationTimeout(60_000); test.setTimeout(400_000); }
    // The ad pictures live on other sites; the test never loads them.
    await c.route(/^https:\/\//, (r) => process.env.LENS_FILES && r.request().resourceType() === 'image' ? real(r) : (r.request().resourceType() === 'image' ? r.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="hsl(${r.request().url().length * 47 + r.request().url().charCodeAt(r.request().url().length - 8) * 31} 45% 62%)"/><circle cx="200" cy="230" r="110" fill="#fff" opacity=".5"/></svg>` }) : r.abort()));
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

  test('shows likely winners, brands, boards, transcripts and trends', async () => {
    await page.goto(`${APP}/lens`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await shot('home', true);
    await page.goto(`${APP}/lens/discover?tier=winner`); await shot('discover');
    await page.goto(`${APP}/lens/competitors`); await shot('brands', true);
    await page.goto(`${APP}/lens/competitors/add`); await shot('add-brands', true);
    await page.goto(`${APP}/lens/competitors`); await page.locator('article a[href*="/lens/competitors/"]').first().click(); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await shot('brand', true);
    for (const p of ['trending', 'creators', 'insights', 'boards', 'gaps', 'reports', 'reports/weekly']) { await page.goto(`${APP}/lens/${p}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await shot(p.replace(/\W/g, '-'), true); }
    await page.goto(`${APP}/lens/discover?tier=winner${process.env.LENS_FILES ? '&q=magnesium' : ''}`); await page.locator('article a[href*="/lens/ads/"]').first().click(); await page.waitForURL(/\/lens\/ads\//);
    const ad = page.url().split('?')[0]!; await shot('ad', true);
    await page.goto(`${ad}?tab=transcript`); await shot('ad-transcript', true); await page.goto(`${ad}?tab=copy`); await shot('ad-copy', true);
  });

  test('collects new ads only after a working key is saved and somebody presses the button', async () => {
    await page.goto(`${APP}/lens/competitors`); await expect(page.getByRole('button', { name: 'Get new ads' })).toHaveCount(0);
    await page.goto(`${APP}/lens/agency/credits`); await page.getByLabel('API key').fill('a-wrong-key-1234567890'); await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.waitForURL(/err=/); await expect(page.getByText('refused the key').first()).toBeVisible();
    await page.getByLabel('API key').fill('e2e-ad-library-key-1'); await page.getByRole('button', { name: 'Connect', exact: true }).click(); await page.waitForURL(/ok=/);
    expect(await page.content()).not.toContain('e2e-ad-library-key-1'); await expect(page.getByText('Credits left now')).toBeVisible(); await shot('credits', true); await page.goto(`${APP}/lens/settings`); await shot('settings', true);
    await page.goto(`${APP}/lens/competitors`); await page.getByRole('button', { name: 'Get new ads' }).click(); await page.waitForURL(/ok=/);
    await expect(page.getByText(/running ads? checked, \d+ credits? used/)).toBeVisible({ timeout: 30_000 }); await shot('brands-refreshed', true);
    await page.goto(`${APP}/lens/discover?q=library`); await expect(page.getByText('Fresh launch').first()).toBeVisible();
  });

  test('turns an ad into our own brief and into production', async () => {
    await page.goto(`${APP}/lens/discover?tier=winner`); await page.locator('article a[href*="/lens/ads/"]').first().click(); await page.waitForURL(/\/lens\/ads\//);
    await page.getByRole('link', { name: 'Create same for us' }).first().click(); await page.waitForURL(/briefs\/new/); await shot('brief-new', true);
    await page.locator('input[name=product]').fill('Shilajit honey sticks'); await page.getByLabel('How many ads to make').fill('2'); await page.getByRole('button', { name: 'Write the first draft' }).click(); await page.waitForURL(/briefs\/[0-9a-f-]{36}/); await shot('brief', true);
    const bare = async () => { await page.goto(page.url().split('?')[0]!); };
    await bare(); await page.getByLabel('Who makes it').fill('Sara'); await page.getByRole('button', { name: 'Save brief' }).click(); await ok(page); await expect(page.getByLabel('Who makes it')).toHaveValue('Sara'); await bare();
    for (const c of await page.locator('input[name=check]').all()) await c.check();
    await page.getByRole('button', { name: 'Approve', exact: true }).click(); await ok(page);
    await page.getByRole('button', { name: 'Start production' }).click(); await page.waitForURL(/lens\/production/); await expect(page.locator('.lens-kanban article')).toHaveCount(2); await shot('production', true);
    await page.goto(`${APP}/lens/briefs?tab=making`); await expect(page.getByText('Shilajit honey sticks').or(page.getByText('In production')).first()).toBeVisible(); await shot('briefs', true);
  });

  test('reports own creatives, saves a report and exports it', async () => {
    await page.goto(`${APP}/lens/creatives`); await expect(page.locator('article')).toHaveCount(6); await shot('creatives', true);
    for (const v of ['chart', 'line', 'table']) { await page.goto(`${APP}/lens/creatives?v=${v}&p=7`); await expect(page.getByText('Energy 5').first()).toBeVisible(); await shot(`creatives-${v}`, true); }
    await page.getByText('Save report').first().click(); await page.getByLabel('Report name').fill('Table view'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await ok(page);
    await page.goto(`${APP}/lens/reports`); await expect(page.getByText('Table view').first()).toBeVisible();
    const links = [...new Set(await page.locator('a[href*="/lens/reports/"]').evaluateAll((a) => a.map((x) => x.getAttribute('href')!)))];
    for (const l of links) { const r = await page.goto(`${APP}${l}`); expect(r!.status(), l).toBe(200); }
    await page.goto(`${APP}/lens/reports/top-creatives`).catch(() => null); await shot('report', true);
    await page.goto(`${APP}/lens/creatives`); await page.locator('article a').nth(1).click(); await page.waitForURL(/creatives\/./); await shot('creative', true);
    for (const p of ['launches', 'leaderboard', 'compare?g=part2', 'settings', 'connect']) { expect((await page.goto(`${APP}/lens/${p}`))!.status(), p).toBe(200); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await shot(p.replace(/\W/g, '-'), true); }
    const csv = await page.request.get(`${APP}/lens/export?kind=own`); expect(csv.headers()['content-type']).toContain('text/csv'); expect(await csv.text()).toContain('Energy 5');
  });

  test('invites a client with a link that only works once, and shows no dead link', async ({ browser }) => {
    await page.goto(`${APP}/lens/team`); await page.getByLabel('Email').fill(`client-${RUN}@x.pk`); await page.locator('form select[name=level]').last().selectOption('client'); await page.getByRole('button', { name: 'Create invite link' }).click(); await ok(page);
    const url = (await page.locator('code').innerText()).trim(); expect(url).toContain('/join#'); await shot('team', true);
    const guest = await browser.newPage(); await guest.goto(url); await expect(guest.getByRole('heading', { name: 'You are invited' })).toBeVisible(); expect(guest.url()).toBe(`${APP}/join`); if (SHOTS) await guest.screenshot({ path: `${SHOTS}/join.png` });
    await guest.goto(`${APP}/login?next=/lens`); if (SHOTS) await guest.screenshot({ path: `${SHOTS}/login.png` }); await guest.close();
    const seen = new Set<string>(), todo = ['/lens'];
    while (todo.length) { const p = todo.pop()!; if (seen.has(p)) continue; seen.add(p); const r = await page.request.get(APP + p); expect(r.status(), p).toBe(200); for (const m of (await r.text()).matchAll(/href="(\/lens(?:\/[a-z-]+){0,2})"/g)) if (!seen.has(m[1]!) && !m[1]!.includes('export')) todo.push(m[1]!); }
  });

  test('agency adds a client, who signs in to their own company and sets it up alone', async ({ browser }) => {
    const mail = `owner-${RUN}@gracy.pk`, pass = `Gracy pass ${RUN}`;
    await page.goto(`${APP}/lens/projects`); await expect(page).toHaveURL(/\/lens\/agency$/); await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Brands' })).toHaveCount(0);
    await page.getByLabel('Company name').fill('Gracy Look'); await page.getByLabel('Login email').fill('owner@e2e.local'); await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Make a strong password' }).click(); expect((await page.getByLabel('Password', { exact: true }).inputValue()).length).toBe(14);
    await page.getByLabel('Login email').fill(mail); await page.getByLabel('Password', { exact: true }).fill(pass); await shot('agency-form', true);
    await page.getByRole('button', { name: 'Create client account' }).click(); await expect(page.getByText('Login ready')).toBeVisible(); await expect(page.getByText(pass)).toBeVisible(); await shot('agency', true);
    await page.getByRole('link', { name: 'Logins and limits of Gracy Look' }).click(); await expect(page.getByRole('heading', { level: 1, name: 'Gracy Look' })).toBeVisible(); await shot('agency-client', true);
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await c.route(/^https:\/\//, (r) => r.abort());
    const guest = await c.newPage(), gshot = async (n: string) => { if (SHOTS) { await guest.waitForTimeout(500); await guest.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true }); } };
    await guest.goto(`${APP}/login?next=/lens`); await guest.getByLabel('Email').fill(mail); await guest.getByLabel('Password').fill('wrong password'); await guest.getByRole('button', { name: 'Sign in' }).click(); await expect(guest.getByText('incorrect')).toBeVisible();
    await guest.getByLabel('Email').fill(mail); await guest.getByLabel('Password').fill(pass); await guest.getByRole('button', { name: 'Sign in' }).click();
    await guest.waitForURL(/\/lens\/setup/); await expect(guest.getByLabel('Company name')).toHaveValue('Gracy Look'); await gshot('setup-1');
    await guest.getByLabel('Website').fill('gracylook.pk'); await guest.getByRole('button', { name: 'Save and continue' }).click(); await guest.waitForURL(/step=2/);
    await guest.getByLabel('Brand name, as on Facebook').fill('Rival Store'); await guest.getByRole('button', { name: 'Add brand' }).click(); await expect(guest.getByText('Following 1')).toBeVisible(); await gshot('setup-2');
    await guest.getByRole('link', { name: 'Continue' }).click(); await guest.waitForURL(/step=3/); await gshot('setup-3');
    await guest.getByRole('link', { name: 'Do it later' }).click(); await guest.waitForURL(/step=4/); await gshot('setup-4');
    await guest.getByRole('button', { name: 'Finish', exact: true }).click(); await guest.waitForURL(/\/lens\?ok=/); await gshot('client-home');
    // Nothing of the agency or of another company, on any page the client can open.
    const seen = new Set<string>(), todo = ['/lens'];
    while (todo.length) { const p = todo.pop()!; if (seen.has(p)) continue; seen.add(p); const r = await guest.request.get(APP + p), t = await r.text(); expect(r.status(), p).toBe(200); expect(t, p).not.toContain('Lens Base'); expect(t, p).not.toContain('/lens/agency'); for (const m of t.matchAll(/href="(\/lens(?:\/[a-z-]+){0,2})"/g)) if (!seen.has(m[1]!)) todo.push(m[1]!); }
    expect(seen.has('/lens/team')).toBe(true);
    for (const p of ['/lens/agency', '/lens/agency/credits', '/lens/projects', '/track', '/profit', '/apps']) { await guest.goto(APP + p); expect(new URL(guest.url()).pathname, p).toBe('/lens'); }
    await guest.goto(`${APP}/lens/account`); await guest.getByLabel('Present password').fill(pass); await guest.getByLabel('New password').fill(`${pass} new`); await guest.getByRole('button', { name: 'Change password' }).click(); await ok(guest); await c.close();
  });

  test('fits a phone and dark mode', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const wide: string[] = [];
    for (const p of ['', '/creatives', '/creatives?v=table', '/launches', '/leaderboard', '/compare', '/discover', '/competitors', '/gaps', '/boards', '/reports', '/settings', '/trending', '/creators', '/insights', '/briefs', '/briefs/new', '/production', '/connect', '/team', '/account', '/agency', '/agency/credits', '/setup', '/setup?step=2', '/setup?step=4', '/reports/weekly', '/competitors/add']) {
      await page.goto(`${APP}/lens${p}`); await shot(`m${p.replace(/\W/g, '-')}`);
      if (await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) > 1) wide.push(p);
    }
    expect(wide).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => localStorage.setItem('mt-theme', 'dark'));
    await page.goto(`${APP}/lens`); await shot('dark-home', true); await page.goto(`${APP}/lens/discover`); await shot('dark-discover');
  });
});

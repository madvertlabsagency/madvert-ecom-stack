/**
 * Opens every page linked from any app's menu, for every brand the earlier specs created (empty brands, set-up brands
 * and demo workspaces). Runs last by file name. Catches pages whose query fails only when somebody opens them.
 */
import { expect, test } from '@playwright/test';

const APP = process.env.E2E_APP_URL!;
const START = ['/apps', '/connections', '/brands', '/team', '/audit', '/dashboard', '/profit', '/supply', '/marketing', '/customers', '/research', '/track'];
const session = 'base64-' + Buffer.from(JSON.stringify({ access_token: 'e2e-access-token', token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'e2e-refresh',
  user: { id: '00000000-0000-4000-8000-00000000e2e0', aud: 'authenticated', role: 'authenticated', email: 'owner@e2e.local' } })).toString('base64url');

test('every page in every menu opens', async ({ request }) => {
  test.setTimeout(300_000);
  const get = async (path: string, brand = '') => {
    const r = await request.get(APP + path, { headers: { cookie: `sb-127-auth-token=${session}${brand && `; mt_brand=${brand}`}` } });
    return { status: r.status(), html: await r.text() };
  };
  const select = /<select[^>]*id="brand-switch"[\s\S]*?<\/select>/.exec((await get('/brands')).html)?.[0] ?? '';
  const brands = [...select.matchAll(/value="([0-9a-f-]{36})"/g)].map((m) => m[1]!);
  expect(brands.length).toBeGreaterThan(0);
  const broken: string[] = [];
  let opened = 0;
  for (const brand of brands) {
    const seen = new Set(START), queue = [...START];
    while (queue.length) {
      await Promise.all(queue.splice(0, 6).map(async (path) => {
        const { status, html } = await get(path, brand);
        opened++;
        if (status !== 200 || !/<h1/.test(html)) broken.push(`${path} (${status}, brand ${brand})`);
        for (const nav of html.match(/<nav[\s\S]*?<\/nav>/g) ?? []) for (const m of nav.matchAll(/href="(\/[^"#]*)/g)) {
          const href = m[1]!.replaceAll('&amp;', '&');
          if (!href.startsWith('/api/') && !seen.has(href)) { seen.add(href); queue.push(href); }
        }
      }));
    }
  }
  console.log(`opened ${opened} pages for ${brands.length} brands`);
  expect(broken).toEqual([]);
});

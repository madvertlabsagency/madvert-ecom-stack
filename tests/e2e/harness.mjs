/**
 * End-to-end stand-ins for the two things we can't run locally:
 *  1. The Shopify storefront. Renders the REAL theme files (sections/order-tracking.liquid, snippets/tracking-head.liquid,
 *     locales, assets) from THEME_DIR with liquidjs, and forwards /apps/track/* to the Next app's /api/proxy/* with a
 *     Shopify-style App Proxy signature, exactly as Shopify does.
 *  2. Supabase Auth (GoTrue): answers GET /auth/v1/user for one fixed e2e access token.
 * Test-only. Never deployed.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Liquid } from 'liquidjs';
import postgres from 'postgres';

const PORT = Number(process.env.HARNESS_PORT ?? 3200);
const APP = process.env.E2E_APP_URL ?? 'http://127.0.0.1:3100';
const THEME = path.resolve(process.env.THEME_DIR ?? '../earthlyelementalstheme');
const SECRET = process.env.SHOPIFY_CLIENT_SECRET ?? 'e2e-shopify-secret';
const SHOP = process.env.E2E_SHOP ?? 'ee-e2e.myshopify.com';
export const E2E_USER = { id: '00000000-0000-4000-8000-00000000e2e0', email: 'owner@e2e.local' };
const ACCESS_TOKEN = process.env.E2E_ACCESS_TOKEN ?? 'e2e-access-token';

// People created by the app itself sign in against the same test database, as GoTrue would.
const sql = postgres(process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/madvert', { max: 2 }), signedIn = new Map();
const asUser = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
const stripHeader = (s) => s.slice(s.indexOf('{', s.indexOf('*/') > -1 ? s.indexOf('*/') : 0));
const locale = JSON.parse(stripHeader(fs.readFileSync(path.join(THEME, 'locales/en.default.json'), 'utf8')));
const lookup = (key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), locale);

const engine = new Liquid({ root: [path.join(THEME, 'sections'), path.join(THEME, 'snippets')], extname: '.liquid', jsTruthy: false });
engine.registerFilter('t', (key) => lookup(key) ?? `translation missing: ${key}`);
engine.registerFilter('asset_url', (f) => `/assets/${f}`);
engine.registerFilter('stylesheet_tag', (u) => `<link rel="stylesheet" href="${u}">`);
engine.registerFilter('json', (v) => JSON.stringify(v ?? null));
function sectionDefaults(file) {
  const src = fs.readFileSync(path.join(THEME, 'sections', file), 'utf8');
  const schema = JSON.parse(/{% schema %}([\s\S]*?){% endschema %}/.exec(src)[1]);
  return Object.fromEntries(schema.settings.filter((s) => s.id).map((s) => [s.id, s.default ?? '']));
}

async function trackingPage() {
  const tpl = JSON.parse(fs.readFileSync(path.join(THEME, 'templates/page.tracking.json'), 'utf8'));
  const sec = tpl.sections[tpl.order[0]];
  const settings = { ...sectionDefaults('order-tracking.liquid'), ...sec.settings, whatsapp: '+92 300 0000000', email: 'support@example.com', recommendations_collection: null };
  // product-card and icon snippets depend on Shopify product objects; replace with inert stand-ins.
  let src = fs.readFileSync(path.join(THEME, 'sections/order-tracking.liquid'), 'utf8')
    .replace(/{%-?\s*render 'icon'[^%]*%}/g, '<span class="icon"></span>')
    .replace(/{%-?\s*render 'product-card'[^%]*%}/g, '<div class="card">{{ product.title }}</div>')
    .replace(/{% schema %}[\s\S]*?{% endschema %}/, '');
  const body = await engine.parseAndRender(src, {
    section: { id: 'main', settings },
    page: { title: 'Track your order' },
    shop: { customer_accounts_enabled: true, shipping_policy: { url: '/policies/shipping-policy', title: 'Shipping policy' }, refund_policy: null },
    routes: { account_url: '/account', account_login_url: '/account/login', all_products_collection_url: '/collections/all', product_recommendations_url: '/recommendations/products' },
    collections: { all: { products_count: 2, products: [{ title: 'Pure Himalayan Shilajit Resin' }, { title: 'Shilajit Gummies' }] } },
    request: { locale: { iso_code: 'en' } },
    customer: null,
  });
  const head = await engine.parseAndRender(fs.readFileSync(path.join(THEME, 'snippets/tracking-head.liquid'), 'utf8'), {});
  return `<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${head}
<script>/* stands in for content_for_header (Shopify analytics, Meta Pixel): records the URL they would see */
window.__analyticsUrl = location.href; window.__analyticsReferrer = document.referrer;</script>
<link rel="stylesheet" href="/assets/base.css"></head>
<body class="template-page"><header class="site-header"><a href="/">Earthly Elementals</a></header><main id="MainContent">${body}</main><footer>footer</footer></body></html>`;
}

function signedQuery() {
  const params = { shop: SHOP, path_prefix: '/apps/track', timestamp: String(Math.floor(Date.now() / 1000)), logged_in_customer_id: '' };
  const message = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('');
  const signature = crypto.createHmac('sha256', SECRET).update(message).digest('hex');
  return new URLSearchParams({ ...params, signature }).toString();
}

export function sessionCookieValue() {
  const exp = Math.floor(Date.now() / 1000) + 3600 * 24;
  return 'base64-' + Buffer.from(JSON.stringify({ access_token: ACCESS_TOKEN, token_type: 'bearer', expires_in: 86400, expires_at: exp, refresh_token: 'e2e-refresh',
    user: { id: E2E_USER.id, aud: 'authenticated', role: 'authenticated', email: E2E_USER.email } })).toString('base64url');
}

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const LEAN_ORDER = () => ({
  id: 'gid://shopify/Order/5550001', name: '#1042', createdAt: hoursAgo(72), cancelledAt: null, email: 'sana@example.com', phone: null,
  customer: { id: 'gid://shopify/Customer/77', firstName: 'Sana' }, shippingAddress: { firstName: 'Sana', phone: '03211234567' },
  lineItems: { nodes: [{ title: 'Pure Himalayan Shilajit Resin', variantTitle: '30 g', quantity: 1, product: { id: 'gid://shopify/Product/9001' }, image: null }] },
  fulfillments: [{ id: 'gid://shopify/Fulfillment/1', name: '#1042-F1', status: 'SUCCESS', displayStatus: 'OUT_FOR_DELIVERY', createdAt: hoursAgo(60), updatedAt: hoursAgo(2), estimatedDeliveryAt: null,
    trackingInfo: [{ company: 'Insta World', number: 'IW123456', url: 'https://courier.example/iw' }],
    events: { nodes: [
      { status: 'IN_TRANSIT', message: 'Arrived at Lahore hub', happenedAt: hoursAgo(20), city: 'Lahore', province: 'Punjab', estimatedDeliveryAt: null },
      { status: 'OUT_FOR_DELIVERY', message: 'Rider assigned', happenedAt: hoursAgo(2), city: 'Lahore', province: null, estimatedDeliveryAt: null }] } }],
});

// #1043: booked through Insta World, Shopify holds only the tracking number; the history comes from Insta's Merchant API.
const INSTA_ORDER = () => ({ ...LEAN_ORDER(), id: 'gid://shopify/Order/5550002', name: '#1043',
  fulfillments: [{ id: 'gid://shopify/Fulfillment/2', name: '#1043-F1', status: 'SUCCESS', displayStatus: 'FULFILLED', createdAt: hoursAgo(50), updatedAt: hoursAgo(50), estimatedDeliveryAt: null,
    trackingInfo: [{ company: 'Leopards', number: 'LP777', url: null }], events: { nodes: [] } }] });
const INSTA_EVENTS = () => ({ data: [
  { status: 'BOOKED', status_label: 'Booked', courier_status_raw: 'Booked', occurred_at: hoursAgo(50), recorded_at: hoursAgo(50) },
  { status: 'PICKED_UP', status_label: 'Picked up', courier_status_raw: 'Picked', occurred_at: hoursAgo(40), recorded_at: hoursAgo(40) },
  { status: 'DELIVERY_ATTEMPT_FAILED', status_label: 'Delivery attempt failed', courier_status_raw: 'Consignee not at home, Ali', occurred_at: hoursAgo(3), recorded_at: hoursAgo(3) }],
  meta: { tracking_number: 'LP777', current_status: { code: 'DELIVERY_ATTEMPT_FAILED', group: 'exception', label: 'Delivery attempt failed' } } });
const leanOrderFor = (q) => (/1043/.test(q) ? [INSTA_ORDER()] : /1042/.test(q) ? [LEAN_ORDER()] : []);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const chunks = []; for await (const c of req) chunks.push(c);
      const b = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      const [u] = await sql`update auth.users set last_sign_in_at = now() where lower(email) = lower(${b.email ?? ''}) and encrypted_password = extensions.crypt(${b.password ?? ''}, encrypted_password) returning id, email`;
      res.writeHead(u ? 200 : 400, { 'Content-Type': 'application/json' });
      if (!u) return res.end(JSON.stringify({ code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }));
      const token = crypto.randomUUID(); signedIn.set(token, asUser(u));
      return res.end(JSON.stringify({ access_token: token, token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: crypto.randomUUID(), user: asUser(u) }));
    }
    if (url.pathname === '/auth/v1/user' && signedIn.has((req.headers.authorization ?? '').slice(7))) {
      const me = signedIn.get(req.headers.authorization.slice(7));
      if (req.method === 'PUT') { const chunks = []; for await (const c of req) chunks.push(c); await sql`update auth.users set encrypted_password = extensions.crypt(${JSON.parse(Buffer.concat(chunks).toString()).password}, extensions.gen_salt('bf', 4)) where id = ${me.id}`; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(me));
    }
    if (url.pathname === '/auth/v1/user') {
      const ok = req.headers.authorization === `Bearer ${ACCESS_TOKEN}`;
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(ok ? { id: E2E_USER.id, aud: 'authenticated', role: 'authenticated', email: E2E_USER.email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' } : { code: 401, msg: 'invalid JWT' }));
    }
    // Shopify Admin API stand-in (SHOPIFY_API_BASE_OVERRIDE points here in e2e): client credentials grant + shop query.
    if (url.pathname === '/admin/oauth/access_token' && req.method === 'POST') {
      const chunks = []; for await (const c of req) chunks.push(c);
      const p = new URLSearchParams(Buffer.concat(chunks).toString());
      const ok = p.get('grant_type') === 'client_credentials' && p.get('client_secret') === SECRET;
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(ok ? { access_token: 'shpat_e2e', scope: 'read_orders,read_merchant_managed_fulfillment_orders,write_app_proxy', expires_in: 86399 } : { error: 'invalid_client' }));
    }
    if (/^\/admin\/api\/[\d-]+\/graphql\.json$/.test(url.pathname)) {
      const ok = req.headers['x-shopify-access-token'] === 'shpat_e2e';
      const chunks = []; for await (const c of req) chunks.push(c);
      const q = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      // Lean-mode lookups: one Insta World order with courier events, as a courier app writes them to Shopify.
      if (ok && /orders\(first: 5/.test(q.query ?? '')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: { orders: { nodes: leanOrderFor(q.variables?.q ?? '') } } })); }
      if (ok && /order\(id/.test(q.query ?? '')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: { order: [LEAN_ORDER(), INSTA_ORDER()].find((o) => o.id === q.variables?.id) ?? null } })); }
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(ok ? { data: { shop: { name: 'Earthly Elementals (e2e)', myshopifyDomain: SHOP }, orders: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } : {}));
    }
    // InstaWorld Merchant API v2 stand-in (INSTA_API_BASE points here), shaped as its OpenAPI spec.
    // Ad Library data service stand-in (ADLIB_API_BASE_OVERRIDE points here in e2e), in the shape of its published example.
    if (url.pathname.startsWith('/adlib/')) {
      const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.headers['x-api-key'] !== 'e2e-ad-library-key-1') return send(401, { success: false });
      if (url.pathname.endsWith('/credit-balance')) return send(200, { success: true, creditCount: 100 });
      if (url.pathname.endsWith('/company/ads')) return send(200, { success: true, credits_charged: 1, cursor: null, results: [{ ad_archive_id: '7770001', is_active: true, start_date: Math.floor(Date.now() / 1000) - 50 * 86400, end_date: null, page_name: 'Rival Store', snapshot: { body: { text: 'New from the library' }, title: 'Fresh launch', cta_text: 'Shop now', link_url: 'https://rival.pk/products/new', display_format: 'IMAGE', images: [{ resized_image_url: 'https://scontent-x.xx.fbcdn.net/a.jpg' }], videos: [], cards: [] } }] });
      return send(200, { success: true, searchResults: [], data: null });
    }
    if (url.pathname.startsWith('/insta/v2/')) {
      const ok = req.headers.authorization === 'Bearer iw_e2e';
      const found = ok && url.pathname === '/insta/v2/shipments/LP777/events';
      res.writeHead(found ? 200 : ok ? 404 : 401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(found ? INSTA_EVENTS() : { error: { code: ok ? 'not_found' : 'invalid_api_key', message: '', details: [], request_id: 'req_e2e' } }));
    }
    if (url.pathname.startsWith('/auth/v1/')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{}'); }
    if (url.pathname === '/pages/tracking') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(await trackingPage()); }
    if (url.pathname === '/tracking') { res.writeHead(301, { Location: '/pages/tracking' }); return res.end(); }
    if (url.pathname.startsWith('/assets/')) {
      const f = path.join(THEME, 'assets', path.basename(url.pathname));
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'application/octet-stream' });
      return fs.createReadStream(f).pipe(res);
    }
    if (url.pathname === '/recommendations/products') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<div class="scroller"><div class="card">Recommended for this order</div></div>'); }
    if (url.pathname.startsWith('/apps/track/')) {
      // Shopify App Proxy: same path below the prefix, signed query, body passed through, cookies stripped.
      const chunks = []; for await (const c of req) chunks.push(c);
      const sub = url.pathname.slice('/apps/track/'.length);
      const r = await fetch(`${APP}/api/proxy/${sub}?${signedQuery()}`, { method: req.method, headers: { 'Content-Type': req.headers['content-type'] ?? 'application/json', 'X-Shopify-Client-IP': '203.0.113.7' }, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
      res.writeHead(r.status, { 'Content-Type': 'application/json', 'Cache-Control': r.headers.get('cache-control') ?? '' });
      return res.end(await r.text());
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500); res.end(String(e?.stack ?? e));
  }
});
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) server.listen(PORT, '127.0.0.1', () => console.log(`harness on ${PORT}`));

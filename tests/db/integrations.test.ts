import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { asSystem, makeTenant, addStore, restOrder } from './helpers';
import { verifyStore, importOrdersPage } from '@/modules/track/shopify/importer';
import { writeBackTrackingUrl } from '@/modules/track/automations/engine';
import { sendNotification } from '@/modules/track/notifications/dispatch';
import { upsertShopifyOrder } from '@/modules/track/shopify/sync';
import { orderFromRest } from '@/modules/track/shopify/mapping';
import { signProxyQuery } from '@/modules/track/shopify/hmac';

/** Local stand-ins for Shopify, Resend and WhatsApp, speaking the documented request/response shapes. */
const calls: { path: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
let throttleOnce = true;
let server: http.Server;
let T: Awaited<ReturnType<typeof makeTenant>>;
let storeId: string, shop: string;

function gqlOrder(n: number) {
  return { id: `gid://shopify/Order/${n}`, name: `#${n}`, createdAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-05T11:00:00Z', cancelledAt: null, closedAt: null,
    email: 'buyer@example.com', phone: '+923009998877', displayFinancialStatus: 'PENDING', displayFulfillmentStatus: 'FULFILLED', currencyCode: 'PKR',
    paymentGatewayNames: ['Cash on Delivery (COD)'], currentTotalPriceSet: { shopMoney: { amount: '4999.00' } }, customer: { id: 'gid://shopify/Customer/77', firstName: 'Bilal' },
    shippingAddress: { firstName: 'Bilal', city: 'Karachi', province: 'Sindh', countryCodeV2: 'PK', phone: '03009998877' },
    lineItems: { nodes: [{ id: `gid://shopify/LineItem/${n}1`, title: 'Shilajit Gummies', variantTitle: null, quantity: 2, product: { id: 'gid://shopify/Product/5' }, variant: { id: 'gid://shopify/ProductVariant/6' }, image: { url: 'https://cdn.shopify.com/x.jpg' } }] },
    fulfillments: [{ id: `gid://shopify/Fulfillment/${n}9`, name: `#${n}-F1`, status: 'SUCCESS', displayStatus: 'IN_TRANSIT', createdAt: '2026-12-05T12:00:00Z', updatedAt: '2026-12-05T13:00:00Z', estimatedDeliveryAt: null,
      trackingInfo: [{ company: 'PostEx', number: `PX${n}`, url: 'https://courier.example/px' }] }] };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      calls.push({ path: req.url ?? '', headers: req.headers, body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/admin/oauth/access_token') {
        const p = new URLSearchParams(body);
        if (p.get('grant_type') !== 'client_credentials' || p.get('client_secret') !== 'test-secret') { res.statusCode = 400; return res.end('{"error":"invalid_client"}'); }
        return res.end(JSON.stringify({ access_token: 'shpat_test_token', scope: 'read_orders,read_merchant_managed_fulfillment_orders', expires_in: 86399 }));
      }
      if (req.url?.startsWith('/admin/api/2026-10/graphql.json')) {
        if (req.headers['x-shopify-access-token'] !== 'shpat_test_token') { res.statusCode = 401; return res.end('{}'); }
        const q = JSON.parse(body) as { query: string; variables: Record<string, unknown> };
        if (q.query.includes('shop {')) return res.end(JSON.stringify({ data: { shop: { name: 'Earthly Elementals', myshopifyDomain: shop } } }));
        if (q.query.includes('orders(first')) {
          if (throttleOnce) { throttleOnce = false; return res.end(JSON.stringify({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }], extensions: { cost: { throttleStatus: { currentlyAvailable: 199, restoreRate: 100 } } } })); }
          const page2 = Boolean(q.variables.after);
          return res.end(JSON.stringify({ data: { orders: { nodes: page2 ? [gqlOrder(5002)] : [gqlOrder(5001)], pageInfo: { hasNextPage: !page2, endCursor: page2 ? null : 'c1' } } } }));
        }
        if (q.query.includes('fulfillmentTrackingInfoUpdate')) return res.end(JSON.stringify({ data: { fulfillmentTrackingInfoUpdate: { userErrors: [] } } }));
        return res.end(JSON.stringify({ errors: [{ message: 'unexpected query' }] }));
      }
      if (req.url === '/emails') return res.end(JSON.stringify({ id: 'email_123' }));
      if (req.url?.endsWith('/messages')) return res.end(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.1' }] }));
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, { SHOPIFY_API_BASE_OVERRIDE: base, RESEND_API_BASE: base, WHATSAPP_API_BASE: base, RESEND_API_KEY: 're_test', WHATSAPP_ACCESS_TOKEN: 'wa_test', WHATSAPP_PHONE_NUMBER_ID: '1065' });
  T = await makeTenant('EE Integrations');
  shop = `ee-int-${Date.now()}.myshopify.com`;
  storeId = await addStore(T.brandId, shop);
  await asSystem((tx) => tx`update core.stores set status = 'pending' where id = ${storeId}`);
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('Shopify Admin API (client credentials)', () => {
  it('verifies the connection only after a successful authenticated call, and stores the token encrypted', async () => {
    const r = await asSystem((tx) => verifyStore(tx, T.brandId, storeId));
    expect(r).toEqual({ ok: true, message: 'Connected to Earthly Elementals' });
    const [s] = await asSystem((tx) => tx`select status, granted_scopes from core.stores where id = ${storeId}`);
    expect(s!.status).toBe('verified');
    expect(s!.granted_scopes).toContain('read_orders');
    const [sec] = await asSystem((tx) => tx`select ciphertext, expires_at from core.integration_secrets where owner_id = ${storeId}`);
    expect(sec!.ciphertext).not.toContain('shpat_test_token');
    expect(new Date(sec!.expires_at).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
  });
  it('imports orders page by page, retrying on THROTTLED', async () => {
    const first = await asSystem((tx) => importOrdersPage(tx, T.brandId, storeId, null, '2026-11-01T00:00:00Z'));
    expect(first).toMatchObject({ imported: 1, more: true });
    const second = await asSystem((tx) => importOrdersPage(tx, T.brandId, storeId, 'c1', '2026-11-01T00:00:00Z'));
    expect(second).toMatchObject({ imported: 1, more: false });
    const rows = await asSystem((tx) => tx`select o.order_number, s.tracking_number, s.current_status, o.is_cod from track.orders o join track.shipments s on s.order_id = o.id where o.brand_id = ${T.brandId} order by 1`);
    expect(rows.map((r) => r.tracking_number)).toEqual(['PX5001', 'PX5002']);
    expect(rows.every((r) => r.current_status === 'in_transit' && r.is_cod)).toBe(true);
    const tokenCalls = calls.filter((c) => c.path === '/admin/oauth/access_token');
    expect(tokenCalls).toHaveLength(1); // cached token reused
  });
  it('writes the branded URL back only when enabled and tested, without notifying the customer', async () => {
    const [s] = await asSystem((tx) => tx`select id from track.shipments where tracking_number = 'PX5001' and brand_id = ${T.brandId}`);
    expect(await asSystem((tx) => writeBackTrackingUrl(tx, T.brandId, s!.id))).toBe('skipped: write-back not enabled');
    await asSystem((tx) => tx`update core.stores set writeback_enabled = true, writeback_tested_at = now() where id = ${storeId}`);
    expect(await asSystem((tx) => writeBackTrackingUrl(tx, T.brandId, s!.id))).toBe('written');
    const call = calls.filter((c) => c.body.includes('fulfillmentTrackingInfoUpdate')).at(-1)!;
    const v = JSON.parse(call.body).variables;
    expect(call.body).toContain('notifyCustomer: false');
    expect(v.id).toBe('gid://shopify/Fulfillment/50019');
    expect(v.t.url).toMatch(/^https:\/\/brand\.example\/pages\/tracking#t=[A-Za-z0-9_-]{43}$/);
    // Shopify echoes the change as a fulfillments/update webhook; the branded URL must not replace the courier URL.
    const o = restOrder({ id: 5001, name: '#5001', updated_at: '2026-12-05T14:00:00Z', fulfillments: [{ id: 50019, status: 'success', shipment_status: 'in_transit', tracking_company: 'PostEx', tracking_number: 'PX5001', tracking_url: v.t.url, updated_at: '2026-12-05T14:00:00Z' }] });
    await asSystem((tx) => tx`update track.orders set external_id = '5001' where order_number = '#5001' and brand_id = ${T.brandId}`);
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(o)));
    const [after] = await asSystem((tx) => tx`select courier_tracking_url from track.shipments where id = ${s!.id}`);
    expect(after!.courier_tracking_url).toBe('https://courier.example/px');
  });
});

describe('notification channels', () => {
  it('sends email via Resend with an idempotency key and logs a masked recipient', async () => {
    const r = await asSystem(async (tx) => {
      await tx`update core.brands set messaging_enabled = true where id = ${T.brandId}`;
      await tx`update track.notification_settings set email_from = 'EE <orders@example.com>' where brand_id = ${T.brandId}`;
      await tx`insert into track.notification_templates (brand_id, event, channel, enabled, subject, body) values (${T.brandId}, 'in_transit', 'email', true, 'Order {{order_number}}', 'Hi {{first_name}} {{tracking_url}}')`;
      const [s] = await tx`select id, order_id from track.shipments where tracking_number = 'PX5002' and brand_id = ${T.brandId}`;
      const [j] = await tx`insert into track.notification_jobs (brand_id, shipment_id, order_id, event, channel, idempotency_key) values (${T.brandId}, ${s!.id}, ${s!.order_id}, 'in_transit', 'email', ${`shipment:${s!.id}:in_transit:email`}) returning id`;
      const res = await sendNotification(tx, j!.id);
      const again = await sendNotification(tx, j!.id); // already sent -> no second call
      const [log] = await tx`select recipient_masked, provider_message_id from track.notification_logs where job_id = ${j!.id}`;
      return { res, again, log };
    });
    expect(r.res).toMatchObject({ ok: true, providerMessageId: 'email_123' });
    expect(r.log).toMatchObject({ recipient_masked: 'b***@example.com', provider_message_id: 'email_123' });
    const sent = calls.filter((c) => c.path === '/emails');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers['idempotency-key']).toMatch(/^shipment:/);
    const payload = JSON.parse(sent[0]!.body);
    expect(payload.subject).toBe('Order #5002');
    expect(payload.text).toContain('Hi Bilal https://brand.example/pages/tracking#t=');
  });
  it('sends an approved WhatsApp template with ordered parameters', async () => {
    await asSystem(async (tx) => {
      await tx`insert into track.notification_templates (brand_id, event, channel, enabled, body, whatsapp_template_name, whatsapp_params)
               values (${T.brandId}, 'delivered', 'whatsapp', true, 'ref', 'order_delivered', ${['first_name', 'order_number']})`;
      const [s] = await tx`select id, order_id from track.shipments where tracking_number = 'PX5002' and brand_id = ${T.brandId}`;
      const [j] = await tx`insert into track.notification_jobs (brand_id, shipment_id, order_id, event, channel, idempotency_key) values (${T.brandId}, ${s!.id}, ${s!.order_id}, 'delivered', 'whatsapp', ${`shipment:${s!.id}:delivered:whatsapp`}) returning id`;
      expect((await sendNotification(tx, j!.id)).ok).toBe(true);
    });
    const wa = calls.filter((c) => c.path === '/v27.0/1065/messages').at(-1)!;
    expect(JSON.parse(wa.body)).toMatchObject({ messaging_product: 'whatsapp', to: '923009998877', type: 'template',
      template: { name: 'order_delivered', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Bilal' }, { type: 'text', text: '#5002' }] }] } });
    expect(wa.headers.authorization).toBe('Bearer wa_test');
  });
});

describe('App Proxy route', () => {
  it('rejects unsigned requests and serves signed lookups with no-store, noindex', async () => {
    const { POST } = await import('@/app/api/proxy/[...path]/route');
    const ctx = { params: Promise.resolve({ path: ['lookup'] }) };
    const unsigned = await POST(new Request(`http://x/api/proxy/lookup?shop=${shop}`, { method: 'POST', body: '{}' }), ctx);
    expect(unsigned.status).toBe(401);
    const q = signProxyQuery({ shop, path_prefix: '/apps/track', timestamp: String(Math.floor(Date.now() / 1000)), logged_in_customer_id: '' }, 'test-secret');
    const res = await POST(new Request(`http://x/api/proxy/lookup?${q}`, { method: 'POST', headers: { 'x-forwarded-for': '7.7.7.7' }, body: JSON.stringify({ order: '#5002', contact: '0300 9998877' }) }), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    const body = await res.json();
    expect(body.view.order.number).toBe('#5002');
    expect(JSON.stringify(body)).not.toContain('buyer@example.com');
  });
});

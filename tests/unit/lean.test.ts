import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { signProxyQuery } from '@/modules/track/shopify/hmac';
import { contactMatches, leanToken, readLeanToken, viewFromOrder } from '@/modules/track/lean/view';
import type { LeanShop } from '@/modules/track/lean/config';

const SHOP = 'ee-lean.myshopify.com';
const SECRET = 'lean-secret';
const shop: LeanShop = { shop: SHOP, clientId: 'cid', clientSecret: SECRET, brand: 'Earthly Elementals', apiVersion: '2026-10' };

/** An order as Shopify returns it after a courier app (Insta World) booked two parcels and posted events on one. */
function order(over: Record<string, unknown> = {}) {
  return {
    id: 'gid://shopify/Order/5550001', name: '#1042', createdAt: '2026-12-10T08:00:00Z', cancelledAt: null,
    email: 'Sana@Example.com', phone: null, customer: { id: 'gid://shopify/Customer/77', firstName: 'Sana' },
    shippingAddress: { firstName: 'Sana', phone: '0321 1234567' },
    lineItems: { nodes: [{ title: 'Pure Himalayan Shilajit Resin', variantTitle: '30 g', quantity: 1, product: { id: 'gid://shopify/Product/9001' }, image: { url: 'https://cdn.shopify.com/a.jpg' } }] },
    fulfillments: [
      { id: 'gid://shopify/Fulfillment/1', name: '#1042-F1', status: 'SUCCESS', displayStatus: 'OUT_FOR_DELIVERY', createdAt: '2026-12-10T12:00:00Z', updatedAt: '2026-12-12T09:00:00Z', estimatedDeliveryAt: null,
        trackingInfo: [{ company: 'Insta World', number: 'IW123456', url: 'https://instaworld.example/track/IW123456' }],
        events: { nodes: [
          { status: 'IN_TRANSIT', message: 'Arrived at Lahore hub', happenedAt: '2026-12-11T10:00:00Z', city: 'Lahore', province: 'Punjab', estimatedDeliveryAt: '2026-12-13T00:00:00Z' },
          { status: 'OUT_FOR_DELIVERY', message: 'Rider assigned', happenedAt: '2026-12-12T09:00:00Z', city: 'Lahore', province: null, estimatedDeliveryAt: null },
          { status: 'SOMETHING_NEW', message: 'ignored', happenedAt: '2026-12-12T10:00:00Z', city: null, province: null, estimatedDeliveryAt: null },
        ] } },
      { id: 'gid://shopify/Fulfillment/2', name: '#1042-F2', status: 'SUCCESS', displayStatus: 'FULFILLED', createdAt: '2026-12-10T12:05:00Z', updatedAt: '2026-12-10T12:05:00Z', estimatedDeliveryAt: null,
        trackingInfo: [{ company: 'Insta World', number: 'IW999', url: 'http://insecure.example' }], events: { nodes: [] } },
    ],
    ...over,
  };
}

describe('lean view from Shopify data', () => {
  it('derives status, timeline and ETA only from Shopify fulfillment events', () => {
    const v = viewFromOrder(shop, order(), 'tok');
    expect(v.shipments).toHaveLength(2);
    const [a, b] = v.shipments;
    expect(a).toMatchObject({ status: 'out_for_delivery', stage: 4, courier: 'Insta World', trackingNumber: 'IW123456', courierTrackingUrl: 'https://instaworld.example/track/IW123456' });
    expect(a!.estimatedDelivery).toEqual({ date: '2026-12-13T00:00:00.000Z', source: 'courier' });
    expect(a!.events.map((e) => e.status)).toEqual(['out_for_delivery', 'in_transit', 'ready_for_pickup']); // unknown status ignored, not guessed
    expect(a!.events[0]!.location).toBe('Lahore');
    expect(b).toMatchObject({ status: 'ready_for_pickup', label: 'Ready for courier pickup', courierTrackingUrl: null, estimatedDelivery: null });
  });
  it('leaks no contact data', () => {
    const json = JSON.stringify(viewFromOrder(shop, order(), 'tok'));
    for (const pii of ['Sana@Example.com', 'sana@example.com', '0321', '1234567']) expect(json).not.toContain(pii);
  });
  it('shows a placed-but-not-booked order with no invented shipment', () => {
    const v = viewFromOrder(shop, order({ fulfillments: [] }), 'tok');
    expect(v.shipments).toEqual([]);
    expect(v.order!.number).toBe('#1042');
  });
  it('a delivered parcel is not regressed by a late in-transit scan', () => {
    const o = order();
    (o.fulfillments[0]!.events.nodes as unknown[]).push({ status: 'DELIVERED', message: null, happenedAt: '2026-12-12T15:00:00Z', city: null, province: null, estimatedDeliveryAt: null },
      { status: 'IN_TRANSIT', message: 'late scan', happenedAt: '2026-12-12T16:00:00Z', city: null, province: null, estimatedDeliveryAt: null });
    const a = viewFromOrder(shop, o, 't').shipments[0]!;
    expect(a.status).toBe('delivered');
    expect(a.estimatedDelivery).toBeNull();
  });
});

describe('lean verification and links', () => {
  it('matches email case-insensitively and phone by the last 10 digits', () => {
    expect(contactMatches(order(), 'sana@example.com ')).toBe(true);
    expect(contactMatches(order(), '+92 321 1234567')).toBe(true);
    expect(contactMatches(order(), '4567')).toBe(false);
    expect(contactMatches(order(), 'other@example.com')).toBe(false);
  });
  it('tokens are opaque, URL-safe, shop-bound and expire', () => {
    const t = leanToken(shop, '5550001', Date.UTC(2026, 11, 10));
    expect(t).toMatch(/^[A-Za-z0-9_-]{40,128}$/);
    expect(t).not.toContain('5550001');
    expect(readLeanToken(shop, t, Date.UTC(2026, 11, 20))).toBe('5550001');
    expect(readLeanToken({ ...shop, shop: 'other.myshopify.com' }, t, Date.UTC(2026, 11, 20))).toBeNull();
    expect(readLeanToken(shop, t, Date.UTC(2027, 7, 1))).toBeNull(); // past 180 days
    const saved = process.env.MT_ENCRYPTION_KEY;
    delete process.env.MT_ENCRYPTION_KEY; // lean default: key derived from each store's app secret
    const d = leanToken(shop, '5550001', Date.UTC(2026, 11, 10));
    expect(readLeanToken(shop, d, Date.UTC(2026, 11, 20))).toBe('5550001');
    expect(readLeanToken({ ...shop, clientSecret: 'other-secret' }, d, Date.UTC(2026, 11, 20))).toBeNull();
    if (saved === undefined) delete process.env.MT_ENCRYPTION_KEY; else process.env.MT_ENCRYPTION_KEY = saved;
    expect(readLeanToken(shop, t.slice(0, 20) + (t[20] === 'A' ? 'B' : 'A') + t.slice(21), Date.UTC(2026, 11, 20))).toBeNull(); // tampered
  });
});

describe('lean App Proxy route (no database)', () => {
  let server: http.Server;
  const queries: string[] = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = ''; req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/admin/oauth/access_token') return res.end(JSON.stringify({ access_token: 'shpat_lean', expires_in: 86399 }));
        const q = JSON.parse(body) as { query: string; variables: Record<string, string> };
        queries.push(JSON.stringify(q.variables));
        if (q.query.includes('orders(')) return res.end(JSON.stringify({ data: { orders: { nodes: [order()] } } }));
        if (q.query.includes('order(id')) return res.end(JSON.stringify({ data: { order: q.variables.id === 'gid://shopify/Order/5550001' ? order() : null } }));
        res.end('{}');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    Object.assign(process.env, { MT_MODE: 'lean', SHOPIFY_API_BASE_OVERRIDE: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      MT_LEAN_SHOPS: JSON.stringify([{ shop: SHOP, clientId: 'cid', clientSecret: SECRET, brand: 'Earthly Elementals' }]) });
  });
  afterAll(() => { delete process.env.MT_MODE; delete process.env.MT_LEAN_SHOPS; return new Promise<void>((r) => server.close(() => r())); });

  const call = async (action: string, body: unknown, secret = SECRET, ip = '198.51.100.1') => {
    const { POST } = await import('@/app/api/proxy/[...path]/route');
    const q = signProxyQuery({ shop: SHOP, path_prefix: '/apps/track', timestamp: String(Math.floor(Date.now() / 1000)), logged_in_customer_id: '' }, secret);
    return POST(new Request(`http://x/api/proxy/${action}?${q}`, { method: 'POST', headers: { 'x-shopify-client-ip': ip }, body: JSON.stringify(body) }), { params: Promise.resolve({ path: [action] }) });
  };

  it('rejects a request signed with the wrong secret', async () => {
    expect((await call('lookup', { order: '1042', contact: 'sana@example.com' }, 'wrong')).status).toBe(401);
  });
  it('finds the order by number + phone, then reopens it from the secure link', async () => {
    const res = await call('lookup', { order: '1042', contact: '0321-1234567' });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    const { view } = await res.json();
    expect(view.shipments[0].status).toBe('out_for_delivery');
    expect(queries.at(-1)).toContain('name:\\"1042\\" OR name:\\"#1042\\"');
    const again = await call('view', { token: view.token });
    expect((await again.json()).view.order.number).toBe('#1042');
  });
  it('gives the same not-found answer for a wrong contact, and rate-limits guessing', async () => {
    const r = await call('lookup', { order: '1042', contact: 'nobody@example.com' }, SECRET, '198.51.100.2');
    expect(r.status).toBe(404);
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await call('lookup', { order: `${2000 + i}`, contact: 'x@example.com' }, SECRET, '198.51.100.3')).status);
    expect(codes.slice(0, 8).every((c) => c === 404)).toBe(true);
    expect(codes.slice(8)).toEqual([429, 429]);
  });
  it('health reports lean mode without a database', async () => {
    const { GET } = await import('@/app/api/health/route');
    expect(await (await GET()).json()).toEqual({ ok: true, mode: 'lean' });
  });
});

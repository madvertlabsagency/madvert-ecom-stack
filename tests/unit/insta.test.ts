import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { INSTA_MAP, clearInstaCache, instaForOrder } from '@/modules/track/lean/insta';
import { shopifyTrackingNumbers, viewFromOrder } from '@/modules/track/lean/view';
import type { LeanShop } from '@/modules/track/lean/config';
import { STATUSES } from '@/modules/track/status';

/** Responses shaped exactly as InstaWorld's OpenAPI spec (docs/couriers/instaworld/openapi.yaml) describes them. */
const EVENTS: Record<string, unknown> = {
  LP777: {
    data: [
      { status: 'BOOKED', status_label: 'Booked', courier_status_raw: 'Booked', occurred_at: '2026-12-10T17:00:00+05:00', recorded_at: '2026-12-10T17:01:00+05:00' },
      { status: 'PICKED_UP', status_label: 'Picked up', courier_status_raw: 'Shipment picked', occurred_at: '2026-12-11T11:00:00+05:00', recorded_at: '2026-12-11T11:05:00+05:00' },
      { status: 'IN_TRANSIT', status_label: 'In transit', courier_status_raw: 'Dispatched to LHE', occurred_at: '2026-12-11T20:00:00+05:00', recorded_at: '2026-12-11T20:02:00+05:00' },
      { status: 'ON_HOLD', status_label: 'On hold', courier_status_raw: 'Consignee asked to hold', occurred_at: '2026-12-12T10:00:00+05:00', recorded_at: '2026-12-12T10:01:00+05:00' },
      { status: 'CLAIM_IN_PROCESS', status_label: 'Claim in process', courier_status_raw: null, occurred_at: '2026-12-12T11:00:00+05:00', recorded_at: '2026-12-12T11:00:00+05:00' },
    ],
    meta: { tracking_number: 'LP777', current_status: { code: 'ON_HOLD', group: 'exception', label: 'On hold' } },
  },
  TCS555: {
    data: [{ status: 'DELIVERED', status_label: 'Delivered', courier_status_raw: 'Delivered to Ali', occurred_at: '2026-12-13T14:00:00+05:00', recorded_at: '2026-12-13T14:10:00+05:00' }],
    meta: { tracking_number: 'TCS555', current_status: { code: 'DELIVERED', group: 'final', label: 'Delivered' } },
  },
};
const LIST: Record<string, unknown[]> = {
  '1050': [{ id: 1, tracking_number: 'TCS555', ref_no: '1050', location_id: 3, status: { code: 'DELIVERED', group: 'final', label: 'Delivered' },
    status_changed_at: '2026-12-13T14:00:00+05:00', courier: { name: 'TCS', code: '12' }, consignee: { name: 'Ali', phone: '+923001234567', city: 'Lahore' } }],
};

let server: http.Server;
const calls: { path: string; auth: string | undefined }[] = [];
let failAll = false;
const shop = (key: string | null = 'iw_test'): LeanShop => ({ shop: 'ee.myshopify.com', clientId: 'c', clientSecret: 's', brand: 'EE', apiVersion: '2026-10', instaApiKey: key });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    calls.push({ path: url.pathname + url.search, auth: req.headers.authorization });
    res.setHeader('Content-Type', 'application/json');
    if (failAll) { res.statusCode = 429; res.setHeader('Retry-After', '30'); return res.end(JSON.stringify({ error: { code: 'rate_limited', message: 'slow down', details: [], request_id: 'req_1' } })); }
    if (req.headers.authorization !== 'Bearer iw_test') { res.statusCode = 401; return res.end(JSON.stringify({ error: { code: 'invalid_api_key', message: 'bad key', details: [], request_id: 'req_2' } })); }
    const ev = url.pathname.match(/^\/v2\/shipments\/([^/]+)\/events$/);
    if (ev) {
      const body = EVENTS[decodeURIComponent(ev[1]!)];
      if (!body) { res.statusCode = 404; return res.end(JSON.stringify({ error: { code: 'not_found', message: 'nope', details: [], request_id: 'req_3' } })); }
      return res.end(JSON.stringify(body));
    }
    if (url.pathname === '/v2/shipments') return res.end(JSON.stringify({ data: LIST[url.searchParams.get('ref_no') ?? ''] ?? [], meta: { next_cursor: null, previous_cursor: null, limit: 5 } }));
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  process.env.INSTA_API_BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v2`;
});
afterAll(() => { delete process.env.INSTA_API_BASE; return new Promise<void>((r) => server.close(() => r())); });
beforeEach(() => { calls.length = 0; failAll = false; clearInstaCache(); });

const fulfillment = (tn: string, company = 'Leopards') => ({
  id: 'gid://shopify/Fulfillment/1', name: '#1042-F1', status: 'SUCCESS', displayStatus: 'IN_TRANSIT', createdAt: '2026-12-10T12:00:00Z', updatedAt: '2026-12-11T09:00:00Z', estimatedDeliveryAt: null,
  trackingInfo: [{ company, number: tn, url: `https://courier.example/${tn}` }],
  events: { nodes: [{ status: 'IN_TRANSIT', message: 'copied into Shopify', happenedAt: '2026-12-11T09:00:00Z', city: null, province: null, estimatedDeliveryAt: null }] },
});
const order = (fulfillments: unknown[], name = '#1042') => ({
  id: 'gid://shopify/Order/1', name, createdAt: '2026-12-10T08:00:00Z', cancelledAt: null, email: 'a@b.c', phone: null,
  customer: null, shippingAddress: { firstName: 'Ali', phone: '03001234567' }, lineItems: { nodes: [] }, fulfillments,
});

describe('InstaWorld tracking (official Merchant API v2)', () => {
  it('maps only canonical statuses and leaves claims and UNKNOWN out', () => {
    for (const s of Object.values(INSTA_MAP)) expect(STATUSES).toContain(s);
    expect(INSTA_MAP.CLAIM_IN_PROCESS).toBeUndefined();
    expect(INSTA_MAP.UNKNOWN).toBeUndefined();
  });

  it('uses Insta history for a parcel Shopify knows, with the bearer key, and shows Insta wording only where it adds something', async () => {
    const o = order([fulfillment('LP777')]);
    const insta = await instaForOrder(shop(), o.name, shopifyTrackingNumbers(o));
    expect(calls).toEqual([{ path: '/v2/shipments/LP777/events', auth: 'Bearer iw_test' }]);
    const s = viewFromOrder(shop(), o, 'tok', insta).shipments[0]!;
    expect(s).toMatchObject({ status: 'delivery_delayed', isException: true, courier: 'Leopards', trackingNumber: 'LP777', courierTrackingUrl: 'https://courier.example/LP777', estimatedDelivery: null });
    expect(s.events.map((e) => e.status)).toEqual(['delivery_delayed', 'in_transit', 'picked_up', 'ready_for_pickup']);
    expect(s.events[0]!.description).toBe('On hold');
    expect(s.events[3]!.description).toBe('Booked');
    expect(s.events.some((e) => e.description === 'copied into Shopify')).toBe(false); // Insta replaces the Shopify copy
    expect(JSON.stringify(s)).not.toContain('Consignee asked'); // raw courier wording is never shown
  });

  it('finds parcels by order number when Shopify has no tracking number yet, and never shows the consignee', async () => {
    const o = order([], '#1050');
    const insta = await instaForOrder(shop(), o.name, shopifyTrackingNumbers(o));
    expect(calls.map((c) => c.path)).toEqual(['/v2/shipments?ref_no=%231050&limit=5', '/v2/shipments?ref_no=1050&limit=5', '/v2/shipments/TCS555/events']);
    const v = viewFromOrder(shop(), o, 'tok', insta);
    expect(v.shipments).toHaveLength(1);
    expect(v.shipments[0]).toMatchObject({ status: 'delivered', courier: 'TCS', trackingNumber: 'TCS555', courierTrackingUrl: null });
    const json = JSON.stringify(v);
    for (const pii of ['Delivered to Ali', '+923001234567', 'Lahore']) expect(json).not.toContain(pii);
  });

  it('caches per parcel so repeat views do not spend Insta rate limit', async () => {
    const o = order([fulfillment('LP777')]);
    await instaForOrder(shop(), o.name, shopifyTrackingNumbers(o));
    await instaForOrder(shop(), o.name, shopifyTrackingNumbers(o));
    expect(calls).toHaveLength(1);
  });

  it('falls back to Shopify data when Insta is rate-limited, the key is wrong, the parcel is unknown, or no key is set', async () => {
    const o = order([fulfillment('LP777')]);
    failAll = true;
    expect((await instaForOrder(shop(), o.name, ['LP777'])).size).toBe(0);
    failAll = false;
    expect((await instaForOrder(shop('iw_wrong'), o.name, ['LP777'])).size).toBe(0);
    clearInstaCache();
    expect((await instaForOrder(shop(), o.name, ['NOPE1'])).size).toBe(0);
    calls.length = 0;
    expect((await instaForOrder(shop(null), o.name, ['LP777'])).size).toBe(0);
    expect(calls).toHaveLength(0);
    const s = viewFromOrder(shop(), o, 'tok', new Map()).shipments[0]!;
    expect(s.status).toBe('in_transit');
    expect(s.events[0]!.description).toBe('copied into Shopify');
  });
});

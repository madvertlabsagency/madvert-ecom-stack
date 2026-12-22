import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildEvent, e164, KLAVIYO_METRICS, KLAVIYO_REVISION, syncInstaToKlaviyo } from '@/modules/track/lean/klaviyo';
import { INSTA_MAP } from '@/modules/track/lean/insta';
import { readLeanToken } from '@/modules/track/lean/view';
import type { LeanShop } from '@/modules/track/lean/config';

const NOW = Date.parse('2026-12-21T12:00:00Z');
const row = (tn: string, code: string, ref: string | null, at = '2026-12-21T11:30:00Z') => ({
  id: 1, tracking_number: tn, ref_no: ref, location_id: 3, status: { code, group: 'x', label: code }, status_changed_at: at,
  updated_at: at, courier: { name: 'Leopards', code: '7' }, consignee: { name: 'Ali', phone: '03001234567', city: 'Lahore' },
});
const ORDER = {
  id: 'gid://shopify/Order/555', name: '#1042', cancelledAt: null, email: 'Ali@Example.com', phone: null,
  shippingAddress: { firstName: 'Ali', phone: '0300 1234567' }, lineItems: { nodes: [{ title: 'Shilajit Gummies', quantity: 2 }] }, fulfillments: [],
};

let server: http.Server;
let instaRows: unknown[] = [];
let klaviyoStatus = 202;
const sent: { headers: http.IncomingHttpHeaders; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
const instaQueries: string[] = [];
const shop = (over: Partial<LeanShop> = {}): LeanShop => ({
  shop: 'ee.myshopify.com', clientId: 'c', clientSecret: 's', brand: 'EE', apiVersion: '2026-10', instaApiKey: 'iw_test',
  klaviyoPrivateKey: 'pk_test', storefrontUrl: 'https://earthlyelementals.pk', ...over,
});

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (url.pathname === '/insta/shipments') { instaQueries.push(url.search); res.end(JSON.stringify({ data: instaRows, meta: { next_cursor: null } })); return; }
      if (url.pathname.endsWith('/oauth/access_token')) { res.end(JSON.stringify({ access_token: 't', expires_in: 3600 })); return; }
      if (url.pathname.endsWith('/graphql.json')) {
        const q = JSON.parse(raw).variables.q as string;
        res.end(JSON.stringify({ data: { orders: { nodes: q.includes('#1042') ? [ORDER] : [] } } })); return;
      }
      if (url.pathname === '/api/events') { sent.push({ headers: req.headers, body: JSON.parse(raw) }); res.statusCode = klaviyoStatus; res.end(); return; }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.INSTA_API_BASE = `${base}/insta`;
  process.env.KLAVIYO_API_BASE = base;
  process.env.SHOPIFY_API_BASE_OVERRIDE = base;
});
afterAll(() => { server.close(); delete process.env.INSTA_API_BASE; delete process.env.KLAVIYO_API_BASE; delete process.env.SHOPIFY_API_BASE_OVERRIDE; });
beforeEach(() => { sent.length = 0; instaQueries.length = 0; instaRows = []; klaviyoStatus = 202; });

describe('Klaviyo courier events', () => {
  it('only maps statuses Insta defines', () => {
    for (const code of Object.keys(KLAVIYO_METRICS)) expect(INSTA_MAP[code]).toBeDefined();
  });

  it('normalises Pakistani mobiles to E.164 and refuses anything else', () => {
    expect(e164('0300 1234567')).toBe('+923001234567');
    expect(e164('+92 300 1234567')).toBe('+923001234567');
    expect(e164('3001234567')).toBe('+923001234567');
    expect(e164('12345')).toBeNull();
    expect(e164(null)).toBeNull();
  });

  it('builds an event with a de-duplication key, a working secure link and no address', () => {
    const e = buildEvent(shop(), row('LP1', 'OUT_FOR_DELIVERY', '1042'), ORDER)!;
    const a = e.data.attributes;
    expect(a.unique_id).toBe('LP1:OUT_FOR_DELIVERY');
    expect(a.metric.data.attributes.name).toBe('Shipment Out for Delivery');
    expect(a.profile.data.attributes).toEqual({ email: 'ali@example.com', phone_number: '+923001234567', first_name: 'Ali' });
    expect(a.properties).toMatchObject({ order_number: '#1042', tracking_number: 'LP1', courier: 'Leopards', status: 'out_for_delivery', item_count: 2 });
    const link = String(a.properties.tracking_url);
    expect(link.startsWith('https://earthlyelementals.pk/pages/tracking#t=')).toBe(true);
    expect(readLeanToken(shop(), link.split('#t=')[1]!)).toBe('555');
    expect(JSON.stringify(e)).not.toMatch(/Lahore|address1|city/);
  });

  it('skips statuses without a template and orders without any contact', () => {
    expect(buildEvent(shop(), row('LP1', 'BOOKED', '1042'), ORDER)).toBeNull();
    expect(buildEvent(shop(), { ...row('LP1', 'DELIVERED', '1042'), consignee: {} }, { ...ORDER, email: null, shippingAddress: {} })).toBeNull();
  });

  it('syncs recent shipments, skips stale or unknown ones, and sends the Klaviyo headers', async () => {
    instaRows = [
      row('LP1', 'DELIVERED', '1042'),
      row('LP2', 'BOOKED', '1042'),
      row('LP3', 'IN_TRANSIT', '9999'),
      row('LP4', 'IN_TRANSIT', '1042', '2026-12-19T10:00:00Z'),
      row('LP5', 'IN_TRANSIT', null),
    ];
    const r = await syncInstaToKlaviyo(shop(), 60, NOW);
    expect(r).toMatchObject({ scanned: 5, sent: 1, errors: 0, skipped: { status_not_sent: 1, order_not_found: 1, too_old: 1, no_reference: 1 } });
    expect(instaQueries[0]).toContain(`updated_since=${encodeURIComponent('2026-12-21T11:00:00.000Z')}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers.authorization).toBe('Klaviyo-API-Key pk_test');
    expect(sent[0]!.headers.revision).toBe(KLAVIYO_REVISION);
    expect(sent[0]!.body.data.attributes.unique_id).toBe('LP1:DELIVERED');
  });

  it('does nothing without both keys, and counts Klaviyo failures without throwing', async () => {
    expect((await syncInstaToKlaviyo(shop({ klaviyoPrivateKey: null }), 60, NOW)).skipped).toEqual({ not_configured: 1 });
    instaRows = [row('LP1', 'DELIVERED', '1042')];
    klaviyoStatus = 400;
    expect(await syncInstaToKlaviyo(shop(), 60, NOW)).toMatchObject({ sent: 0, errors: 1 });
  });
});

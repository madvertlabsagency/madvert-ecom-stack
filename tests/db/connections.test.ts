import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMember, asSystem, asUser, makeTenant } from './helpers';
import { staffAction } from '@/core/db';
import { connectInsta, connectKlaviyo, connectShopify, disconnect, syncKlaviyo } from '@/modules/erp/connections';
import { importOrdersPage } from '@/modules/track/shopify/importer';
import { syncInsta } from '@/modules/track/couriers/instaworld';
import { queueImports, refreshShipment } from '@/modules/track/automations/engine';

/** Local stand-ins for Shopify, InstaWorld and Klaviyo, speaking the documented request/response shapes. */
const calls: { url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
let server: http.Server, instaDown = 0, klavCode = 0, klavFlow = 'draft';
let T: Awaited<ReturnType<typeof makeTenant>>;
const shop = `ee-conn-${Date.now()}.myshopify.com`;
const INSTA = 'iw_good_key', KLAV = 'pk_good_key', SECRET = 'own-secret';

const order = (n: number) => ({ id: `gid://shopify/Order/${n}`, name: `#${n}`, createdAt: '2026-12-05T10:00:00Z', updatedAt: '2026-12-05T11:00:00Z', email: 'b@example.com', phone: null,
  displayFinancialStatus: 'PENDING', displayFulfillmentStatus: 'UNFULFILLED', currencyCode: 'PKR', paymentGatewayNames: [], currentTotalPriceSet: { shopMoney: { amount: '3199.0' } }, currentShippingPriceSet: { shopMoney: { amount: '200.0' } }, currentTotalTaxSet: { shopMoney: { amount: '0.0' } }, taxesIncluded: false,
  shippingAddress: { firstName: 'B', city: 'Karachi', countryCodeV2: 'PK' }, lineItems: { nodes: [{ id: `gid://shopify/LineItem/${n}1`, title: 'Resin', quantity: 1, currentQuantity: 1, sku: 'EE-R', originalUnitPriceSet: { shopMoney: { amount: '2999.0' } }, discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '2999.0' } } }] }, fulfillments: [] });

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const url = req.url ?? '', auth = req.headers.authorization;
      calls.push({ url, headers: req.headers, body });
      const send = (status: number, v: unknown) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(v)); };
      if (url === '/admin/oauth/access_token') return new URLSearchParams(body).get('client_secret') === SECRET ? send(200, { access_token: 'shpat_x', scope: 'read_orders,write_app_proxy', expires_in: 86399 }) : send(400, { error: 'invalid_client' });
      if (url.includes('/graphql.json')) {
        if (body.includes('shop {')) return send(200, { data: { shop: { name: 'EE', myshopifyDomain: shop } } });
        // Like Shopify: a field without its scope rejects the query.
        if (/customer \{|product \{/.test(body)) return send(200, { errors: [{ message: 'Access denied for customer field.' }] });
        return send(200, { data: { orders: { nodes: [order(7001)], pageInfo: { hasNextPage: false, endCursor: null } } } });
      }
      if (url.startsWith('/insta')) {
        if (instaDown) return send(instaDown, { error: {} });
        if (auth !== `Bearer ${INSTA}`) return send(401, { error: { code: 'unauthorized' } });
        if (url === '/insta/me') return send(200, { data: { brand: { id: 1, name: 'Earthly Elementals' }, credential: { scopes: ['shipments:read'] } } });
        if (url.startsWith('/insta/shipments?')) return send(200, { data: [
          { tracking_number: 'IW7001', ref_no: '7001', status: { code: 'IN_TRANSIT' }, updated_at: '2026-12-06T10:00:00Z', courier: { name: 'TCS' } },
          { tracking_number: 'IW9999', ref_no: '9999', status: { code: 'BOOKED' }, updated_at: '2026-12-06T11:00:00Z', courier: null }], meta: { next_cursor: null } });
        if (url === '/insta/shipments/IW7001/events') return send(200, { data: [
          { status: 'PICKED_UP', status_label: 'Picked up', occurred_at: '2026-12-06T08:00:00Z' }, { status: 'IN_TRANSIT', status_label: 'In transit', occurred_at: null, recorded_at: '2026-12-06T10:00:00Z' },
          { status: 'CLAIM_IN_PROCESS', recorded_at: '2026-12-06T10:30:00Z' }] });
      }
      if (url.startsWith('/api/')) {
        if (klavCode) return send(klavCode, {});
        if (auth !== `Klaviyo-API-Key ${KLAV}` || !req.headers.revision) return send(401, {});
        if (url === '/api/accounts') return send(200, { data: [{ attributes: { contact_information: { organization_name: 'Earthly Elementals' }, preferred_currency: 'PKR', timezone: 'Asia/Karachi' } }] });
        return send(200, { data: [{ attributes: { name: 'Welcome', status: klavFlow, archived: false } }, { attributes: { name: 'Old', status: 'draft', archived: true } }] });
      }
      send(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, { SHOPIFY_API_BASE_OVERRIDE: base, INSTA_API_BASE: `${base}/insta`, KLAVIYO_API_BASE: base });
  T = await makeTenant('EE Connections');
});
afterAll(async () => { delete process.env.INSTA_API_BASE; delete process.env.KLAVIYO_API_BASE; await new Promise<void>((r) => server.close(() => r())); });

const secrets = () => asSystem((tx) => tx`select name, ciphertext from core.integration_secrets where brand_id = ${T.brandId} order by name`);
const shopify = (clientSecret: string) => asSystem((tx) => connectShopify(tx, T.brandId, { shop, clientId: 'cid', clientSecret }));

describe('Connections', () => {
  it('does not save a Shopify secret that Shopify refuses', async () => {
    await expect(shopify('wrong')).rejects.toThrow(/refused/);
    expect(await secrets()).toHaveLength(0);
  });
  it('connects a store with its own credentials, encrypted, and queues the first import', async () => {
    expect(await shopify(SECRET)).toBe('Connected to EE');
    const s = await secrets();
    expect(s.map((x) => x.name)).toEqual(['admin_access_token', 'client_id', 'client_secret']);
    expect(JSON.stringify(s)).not.toContain(SECRET);
    const jobs = await asSystem((tx) => tx`select type from core.background_jobs where brand_id = ${T.brandId}`);
    expect(jobs.map((j) => j.type)).toContain('shopify.import_orders');
  });
  it('keeps the working credentials when a replacement is refused', async () => {
    await expect(shopify('wrong')).rejects.toThrow();
    const [st] = await asSystem((tx) => tx`select status from core.stores where shop_domain = ${shop}`);
    expect(st!.status).toBe('verified');
    expect(await shopify(SECRET)).toBe('Connected to EE');
  });
  it('refuses a store that belongs to another brand', async () => {
    const other = await makeTenant('Other Conn');
    await expect(asSystem((tx) => connectShopify(tx, other.brandId, { shop, clientId: 'cid', clientSecret: SECRET }))).rejects.toThrow(/another brand/);
  });
  it('imports orders with only read_orders granted', async () => {
    const [st] = await asSystem((tx) => tx`select id from core.stores where shop_domain = ${shop}`);
    expect(await asSystem((tx) => importOrdersPage(tx, T.brandId, st!.id, null, '2026-12-01T00:00:00Z'))).toMatchObject({ imported: 1, failed: 0 });
    const [o] = await asSystem((tx) => tx`select amounts from track.orders where brand_id = ${T.brandId} and order_number = '#7001'`);
    expect(o!.amounts).toEqual({ total: '3199.0', shipping: '200.0', tax: '0.0', taxesIncluded: false, lines: [{ title: 'Resin', sku: 'EE-R', variantId: null, quantity: 1, unitPrice: '2999.0', discountedUnitPrice: '2999.0' }] });
    expect(await asSystem((tx) => tx`select 1 from core.background_jobs where brand_id = ${T.brandId} and type = 'profit.shopify_sales'`)).toHaveLength(1);
  });
  it('connects InstaWorld, links its parcel by order number and reads the tracking history', async () => {
    await expect(asSystem((tx) => connectInsta(tx, T.brandId, 'v1-location-key'))).rejects.toThrow(/iw_/);
    await expect(asSystem((tx) => connectInsta(tx, T.brandId, 'iw_bad'))).rejects.toThrow(/refused/);
    expect(await asSystem((tx) => connectInsta(tx, T.brandId, INSTA))).toBe('Connected to Earthly Elementals');
    const [c] = await asSystem((tx) => tx`select id, status from track.courier_connections where brand_id = ${T.brandId} and provider_code = 'instaworld'`);
    expect(c!.status).toBe('verified');
    expect(await asSystem((tx) => syncInsta(tx, T.brandId, c!.id))).toEqual({ scanned: 2, linked: 1, unmatched: 1 });
    const [s] = await asSystem((tx) => tx`select id, provider_code, courier_name from track.shipments where brand_id = ${T.brandId} and tracking_number = 'IW7001'`);
    expect(s).toMatchObject({ provider_code: 'instaworld', courier_name: 'TCS' });
    expect(await asSystem((tx) => refreshShipment(tx, T.brandId, s!.id))).toBe('instaworld: 2 applied');
    expect(await asSystem((tx) => refreshShipment(tx, T.brandId, s!.id))).toBe('instaworld: 0 applied'); // idempotent
    const [after] = await asSystem((tx) => tx`select current_status from track.shipments where id = ${s!.id}`);
    expect(after!.current_status).toBe('in_transit');
  });
  it('shows a revoked InstaWorld key as an error, but retries a temporary failure', async () => {
    const [c] = await asSystem((tx) => tx`select id from track.courier_connections where brand_id = ${T.brandId} and provider_code = 'instaworld'`);
    instaDown = 503;
    await expect(asSystem((tx) => syncInsta(tx, T.brandId, c!.id))).rejects.toThrow(/503/);
    instaDown = 401;
    await asSystem((tx) => syncInsta(tx, T.brandId, c!.id));
    instaDown = 0;
    const [x] = await asSystem((tx) => tx`select status, last_error from track.courier_connections where id = ${c!.id}`);
    expect(x!.status).toBe('error');
    expect(x!.last_error).toMatch(/refused/);
  });
  it('connects Klaviyo read-only and stores what it reported', async () => {
    await expect(asSystem((tx) => connectKlaviyo(tx, T.brandId, 'pk_bad'))).rejects.toThrow(/refused/);
    expect(await asSystem((tx) => connectKlaviyo(tx, T.brandId, KLAV))).toBe('Connected to Earthly Elementals');
    const [k] = await asSystem((tx) => tx`select status, config from core.integration_connections where brand_id = ${T.brandId} and provider = 'klaviyo'`);
    expect(k).toMatchObject({ status: 'verified', config: { organization: 'Earthly Elementals', flows: [{ name: 'Welcome', status: 'draft' }] } });
    const mb = await asSystem((tx) => tx`select messaging_enabled from core.brands where id = ${T.brandId}`);
    expect(mb[0]!.messaging_enabled).toBe(false);
  });
  it('queues one import per connection per 15 minutes', async () => {
    const other = await makeTenant('Queue Conn');
    await asSystem((tx) => tx`insert into core.stores (brand_id, shop_domain, status) values (${other.brandId}, ${`q-${shop}`}, 'verified')`);
    expect(await asSystem((tx) => queueImports(tx, other.brandId))).toBe(1);
    expect(await asSystem((tx) => queueImports(tx, other.brandId))).toBe(0);
  });
  it('re-reads Klaviyo on its own, survives a hiccup and turns red when the key is refused', async () => {
    const row = async () => (await asSystem((tx) => tx`select id, status, last_error, config from core.integration_connections where brand_id = ${T.brandId} and provider = 'klaviyo'`))[0]!;
    const { id } = await row();
    await asSystem((tx) => queueImports(tx, T.brandId));
    expect((await asSystem((tx) => tx`select payload from core.background_jobs where brand_id = ${T.brandId} and type = 'klaviyo.sync'`))[0]!.payload).toEqual({ connectionId: id });
    const sync = () => asSystem((tx) => syncKlaviyo(tx, T.brandId, id));
    klavFlow = 'live';
    expect(await sync()).toBe('updated');
    expect((await row()).config.flows).toEqual([{ name: 'Welcome', status: 'live' }]);
    klavCode = 503; await sync();
    expect(await row()).toMatchObject({ status: 'verified', last_error: expect.stringContaining('503') });
    klavCode = 401; await sync();
    expect(await row()).toMatchObject({ status: 'error', last_error: expect.stringContaining('refused') });
    klavCode = 0; await asSystem((tx) => connectKlaviyo(tx, T.brandId, KLAV));
    expect(await row()).toMatchObject({ status: 'verified', last_error: null });
  });
  it('is for owners and admins only, and staff never read the keys', async () => {
    const ops = await addMember(T.orgId, 'operations');
    await expect(staffAction(ops, T.brandId, 'manage', (tx) => connectKlaviyo(tx, T.brandId, KLAV))).rejects.toThrow(/permission/);
    await expect(asUser(T.userId, (tx) => tx`select ciphertext from core.integration_secrets where brand_id = ${T.brandId}`).then((r) => { if (r.length) return r; throw new Error('hidden'); })).rejects.toThrow();
  });
  it('disconnecting deletes the keys and keeps the orders', async () => {
    for (const s of ['shopify', 'instaworld', 'klaviyo'] as const) await asSystem((tx) => disconnect(tx, T.brandId, s));
    expect(await secrets()).toHaveLength(0);
    const [o] = await asSystem((tx) => tx`select count(*)::int as n from track.orders where brand_id = ${T.brandId}`);
    expect(o!.n).toBe(1);
  });
});

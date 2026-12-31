import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { signProxyQuery } from '@/modules/track/shopify/hmac';
import { basisPoints, codTicket, percentOf, pkMobile, readTicket, COD_GATEWAY } from '@/modules/track/lean/cod';
import { readLeanToken } from '@/modules/track/lean/view';
import type { LeanShop } from '@/modules/track/lean/config';

const SHOP = 'ee-cod.myshopify.com', SECRET = 'cod-secret';
const shop: LeanShop = { shop: SHOP, clientId: 'cid', clientSecret: SECRET, brand: 'Earthly Elementals', apiVersion: '2026-10' };
const RESIN = '50959010431138', BUNDLE = '50969737494690';
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('cod helpers', () => {
  it('accepts every way of writing a Pakistani mobile number and nothing else', () => {
    for (const p of ['0317 8222595', '+92 317-8222595', '923178222595', '3178222595', '00923178222595']) expect(pkMobile(p)).toBe('+923178222595');
    for (const p of ['', '0317822259', '04235761999', '+14155550123', '03000000000', '031782225951']) expect(pkMobile(p)).toBeNull();
  });
  it('takes a percentage off exactly, in paisa', () => {
    expect(percentOf(299900, basisPoints(0.1))).toBe(29990);
    expect(percentOf(500000, basisPoints(0.1))).toBe(50000);
    expect(percentOf(299999, basisPoints(0.15))).toBe(45000);
    expect(percentOf(100, basisPoints(0.125))).toBe(13);
  });
  it('tickets are signed, shop-bound and expire', () => {
    const now = Date.now(), t = codTicket(shop, now);
    expect(readTicket(shop, t, now + 5000)?.age).toBe(5000);
    expect(readTicket(shop, t, now + 7 * 3600_000)).toBeNull();
    expect(readTicket({ ...shop, shop: 'x.myshopify.com' }, t, now)).toBeNull();
    expect(readTicket(shop, t.replace(/^\d+/, String(now - 9000)), now)).toBeNull();
  });
});

describe('cod order endpoint', () => {
  let server: http.Server;
  let orders: J[], creates: J[], failCreate: null | 'lost' | 'down', discount: J | null, stock: number, ip = 0;
  const variant = (id: string, price: string) => ({ id: `gid://shopify/ProductVariant/${id}`, title: 'Default Title', price, availableForSale: stock > 0, inventoryQuantity: stock, inventoryPolicy: 'DENY',
    product: { title: 'P', status: 'ACTIVE', onlineStoreUrl: 'https://x/products/p' } });
  const percent = (over: J = {}) => ({ codeDiscount: { __typename: 'DiscountCodeBasic', status: 'ACTIVE', usageLimit: null, appliesOncePerCustomer: true, asyncUsageCount: 0, minimumRequirement: null,
    context: { __typename: 'DiscountBuyerSelectionAll' }, customerGets: { items: { __typename: 'AllDiscountItems' }, value: { __typename: 'DiscountPercentage', percentage: 0.1 } }, ...over } });
  const place = (o: J, createdAt = new Date().toISOString()) => {
    const node = { id: `gid://shopify/Order/${9000 + orders.length}`, name: `#${1006 + orders.length}`, createdAt, cancelledAt: null, email: o.email, phone: o.phone,
      totalPriceSet: { shopMoney: { amount: o.transactions[0].amountSet.shopMoney.amount } }, shippingAddress: { phone: o.shippingAddress.phone }, customAttributes: o.customAttributes,
      discountCodes: o.discountCode ? [o.discountCode.itemFixedDiscountCode.code] : [] };
    orders.unshift(node); return node;
  };
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = ''; req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/admin/oauth/access_token') return res.end(JSON.stringify({ access_token: 't', expires_in: 86399 }));
        const q = JSON.parse(body) as { query: string; variables: J };
        const send = (data: J) => res.end(JSON.stringify({ data }));
        if (q.query.includes('CodCreate')) {
          creates.push(q.variables);
          if (failCreate !== 'down') { const o = place(q.variables.order); if (!failCreate) return void setTimeout(() => send({ orderCreate: { userErrors: [], order: o } }), 20); }
          res.statusCode = 502; return res.end('{}');
        }
        if (q.query.includes('CodCode')) return send({ discount });
        if (!q.query.includes('CodCheck')) return send({ shop: { id: 'x' } });
        const prices: J = { [RESIN]: '2999.00', [BUNDLE]: '5000.00' };
        send({ variants: q.variables.ids.map((g: string) => { const id = g.split('/').pop()!; return prices[id] ? variant(id, prices[id]) : null; }), recent: { nodes: orders },
          ...(q.variables.hasCode ? { discount, usedByEmail: { nodes: orders.filter((o) => o.discountCodes.length && q.variables.byEmail.includes(o.email)) }, usedWithCode: { nodes: orders.filter((o) => o.discountCodes.length) } } : {}) });
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    Object.assign(process.env, { MT_MODE: 'lean', SHOPIFY_API_BASE_OVERRIDE: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      MT_LEAN_SHOPS: JSON.stringify([{ shop: SHOP, clientId: 'cid', clientSecret: SECRET, brand: 'Earthly Elementals' }]) });
  });
  afterAll(() => { for (const k of ['MT_MODE', 'MT_LEAN_SHOPS', 'SHOPIFY_API_BASE_OVERRIDE', 'MT_COD_FORM_OFF']) delete process.env[k]; return new Promise<void>((r) => server.close(() => r())); });
  beforeEach(() => { orders = []; creates = []; failCreate = null; discount = percent(); stock = 50; ip += 1; });

  const post = async (action: string, body: unknown, addr = `198.51.100.${ip}`, secret = SECRET) => {
    const { POST } = await import('@/app/api/proxy/[...path]/route');
    const q = signProxyQuery({ shop: SHOP, path_prefix: '/apps/track', timestamp: String(Math.floor(Date.now() / 1000)), logged_in_customer_id: '' }, secret);
    const r = await POST(new Request(`http://x/api/proxy/${action}?${q}`, { method: 'POST', headers: { 'x-shopify-client-ip': addr }, body: JSON.stringify(body) }), { params: Promise.resolve({ path: action.split('/') }) });
    return { status: r.status, body: (await r.json()) as J };
  };
  const form = (over: J = {}): J => ({ ticket: codTicket(shop, Date.now() - 20_000), items: [{ variantId: RESIN, quantity: 1 }], name: 'Sana  Khan', phone: '0321 1234567', email: 'Sana@Example.com',
    address: 'House 12, Street 4, DHA Phase 5', city: 'Lahore', expectedTotalMinor: 299900, ...over });
  const withCode = (over: J = {}) => form({ code: 'shilajit10', expectedTotalMinor: 269910, ...over });

  it('rejects an unsigned call', async () => { expect((await post('cod/order', form(), undefined, 'wrong')).status).toBe(401); });

  it('creates an unpaid COD order with Shopify prices, phone and email', async () => {
    const r = await post('cod/order', form({ utm: { utm_source: 'meta', utm_content: 'x@y.com', evil: '1' } }));
    expect(r.body).toMatchObject({ ok: true, order: { number: '#1006', totalMinor: 299900, total: '2999.00', currency: 'PKR', eventId: 'cod_9000' } });
    expect(readLeanToken(shop, r.body.order.trackToken)).toBe('9000');
    const { order, options } = creates[0]!;
    expect(order).toMatchObject({ email: 'sana@example.com', phone: '+923211234567', financialStatus: 'PENDING', tags: ['COD form'],
      shippingAddress: { firstName: 'Sana', lastName: 'Khan', city: 'Lahore', countryCode: 'PK', phone: '+923211234567' },
      transactions: [{ kind: 'SALE', status: 'PENDING', gateway: COD_GATEWAY, amountSet: { shopMoney: { amount: '2999.00', currencyCode: 'PKR' } } }] });
    expect(order.discountCode).toBeUndefined();
    expect(order.customAttributes.map((a: J) => a.key)).toEqual(['cod_ref', 'cod_net', 'utm_source']);
    expect(JSON.stringify(order.customAttributes)).not.toContain('198.51.100');
    expect(options).toEqual({ inventoryBehaviour: 'DECREMENT_OBEYING_POLICY', sendReceipt: true });
  });

  it('never uses a price or total from the browser', async () => {
    const r = await post('cod/order', form({ expectedTotalMinor: 100, items: [{ variantId: RESIN, quantity: 1, price: '1.00' }] }));
    expect(r.body).toEqual({ ok: false, error: 'total_changed', quote: { subtotalMinor: 299900, discountMinor: 0, totalMinor: 299900 } });
    expect(creates).toHaveLength(0);
  });

  it('names the fields that are wrong; phone and email are both required', async () => {
    const r = await post('cod/order', form({ name: 'A', phone: '12345', email: '', address: 'x', city: '1' }));
    expect(r.status).toBe(400);
    expect(r.body.fields.sort()).toEqual(['address', 'city', 'email', 'name', 'phone']);
    expect((await post('cod/order', form({ address: 'buy at http://spam.example now' }))).body.fields).toEqual(['address']);
    expect((await post('cod/order', form({ items: [{ variantId: RESIN, quantity: 50 }] }))).body.fields).toEqual(['items']);
  });

  it('stops bots: hidden field, forged or instant tickets', async () => {
    expect((await post('cod/order', form({ website: 'x' }))).body.ok).toBe(false);
    expect((await post('cod/order', form({ ticket: 'a.b.c' }))).body.error).toBe('expired');
    const start = await post('cod/start', {});
    expect((await post('cod/order', form({ ticket: start.body.ticket }))).body.error).toBe('too_fast');
    expect(creates).toHaveLength(0);
  });

  it('applies the code to the exact paisa, once per customer by phone or by email', async () => {
    expect((await post('cod/order', withCode())).body.order.total).toBe('2699.10');
    expect(creates[0]!.order.discountCode).toEqual({ itemFixedDiscountCode: { code: 'SHILAJIT10', amountSet: { shopMoney: { amount: '299.90', currencyCode: 'PKR' } } } });
    orders[0]!.createdAt = new Date(Date.now() - 3 * 86400_000).toISOString();
    const byPhone = await post('cod/order', withCode({ email: 'other@example.com' }));
    expect(byPhone.body).toMatchObject({ error: 'code_used', quote: { totalMinor: 299900 } });
    expect((await post('cod/order', withCode({ phone: '03339998887' }))).body.error).toBe('code_used');
    expect((await post('cod/order', withCode({ phone: '03339998887', email: 'new@example.com' }))).body.ok).toBe(true);
    orders.forEach((o) => { o.cancelledAt = new Date().toISOString(); });
    expect((await post('cod/order', withCode())).body.ok).toBe(true); // a cancelled order gives the code back
  });

  it('tells the form what a code is worth', async () => {
    expect((await post('cod/code', { code: ' shilajit10 ' })).body).toEqual({ ok: true, code: 'SHILAJIT10', bp: 1000 });
    discount = percent({ usageLimit: 1, asyncUsageCount: 1 }); expect((await post('cod/code', { code: 'ONCE' })).body.error).toBe('code_used');
    discount = null; expect((await post('cod/code', { code: 'NOPE' })).body.error).toBe('code_invalid');
  });

  it('refuses unknown, expired, used-up and special codes', async () => {
    discount = null; expect((await post('cod/order', withCode())).body.error).toBe('code_invalid');
    discount = percent({ status: 'EXPIRED' }); expect((await post('cod/order', withCode())).body.error).toBe('code_invalid');
    discount = percent({ minimumRequirement: { __typename: 'X' } }); expect((await post('cod/order', withCode())).body.error).toBe('code_invalid');
    discount = percent({ usageLimit: 1, asyncUsageCount: 1 }); expect((await post('cod/order', withCode())).body.error).toBe('code_used');
    expect((await post('cod/order', withCode({ code: '" OR 1' }))).body.error).toBe('code_invalid');
  });

  it('makes one order when the button is tapped twice, and returns the same order on a retry', async () => {
    const f = form();
    const [a, b] = await Promise.all([post('cod/order', f), post('cod/order', f)]);
    const c = await post('cod/order', f);
    expect(creates).toHaveLength(1);
    expect([a, b, c].map((r) => r.body.order?.number)).toEqual(['#1006', '#1006', '#1006']);
  });

  it('finds the order when Shopify took it but the answer was lost, and never repeats the write', async () => {
    failCreate = 'lost';
    expect((await post('cod/order', form())).body).toMatchObject({ ok: true, order: { number: '#1006' } });
    expect(creates).toHaveLength(1);
    failCreate = 'down'; orders = []; creates = [];
    expect((await post('cod/order', form())).status).toBe(502);
    expect(creates).toHaveLength(1);
  });

  it('spots a repeat of the same order, and limits one phone and one network per day', async () => {
    await post('cod/order', form());
    expect((await post('cod/order', form())).body).toEqual({ ok: false, error: 'duplicate', orderNumber: '#1006' });
    expect((await post('cod/order', form({ email: 'someone@example.com' }))).body).toEqual({ ok: false, error: 'duplicate' });
    expect((await post('cod/order', form({ items: [{ variantId: BUNDLE, quantity: 1 }], expectedTotalMinor: 500000 }))).body.ok).toBe(true);
    expect((await post('cod/order', form({ items: [{ variantId: RESIN, quantity: 2 }], expectedTotalMinor: 599800 }))).body.ok).toBe(true);
    expect((await post('cod/order', form({ items: [{ variantId: RESIN, quantity: 3 }], expectedTotalMinor: 899700 }))).body.error).toBe('limit');
    for (let i = 0; i < 9; i++) expect((await post('cod/order', form({ phone: `0333555010${i}`, email: `p${i}@example.com` }))).body.ok).toBe(true);
    expect((await post('cod/order', form({ phone: '03335550222', email: 'q@example.com' }))).body.error).toBe('limit');
    expect((await post('cod/order', form({ phone: '03335550222', email: 'q@example.com' }), '203.0.113.99')).body.ok).toBe(true);
  });

  it('refuses sold-out and unknown products', async () => {
    stock = 1; expect((await post('cod/order', form({ items: [{ variantId: RESIN, quantity: 2 }], expectedTotalMinor: 599800 }))).body.error).toBe('out_of_stock');
    expect((await post('cod/order', form({ items: [{ variantId: '11111', quantity: 1 }] }))).body.error).toBe('out_of_stock');
  });

  it('can be switched off without a code change', async () => {
    process.env.MT_COD_FORM_OFF = '1';
    expect((await post('cod/start', {})).body).toEqual({ ok: false, error: 'unavailable' });
    expect((await post('cod/order', form())).body.error).toBe('unavailable');
    delete process.env.MT_COD_FORM_OFF;
  });
});

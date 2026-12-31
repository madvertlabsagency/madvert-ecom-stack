/** Shopify orders take Supply stock: reserve, release, ship. Hand-checked against 100 gummies and 100 resin. */
import { beforeAll, describe, expect, it } from 'vitest';
import { asSystem, makeTenant } from './helpers';
import { setKit, setOrderStock, syncOrderStock, type OrderStockResult } from '@/modules/supply/orders';
import { addStock, setLotCost } from '@/modules/supply/operations';
import { queueImports } from '@/modules/track/automations/engine';
import type { Ctx } from '@/modules/supply/access';

let T: Awaited<ReturnType<typeof makeTenant>>;
let ctx: Ctx;
let wh: string;
const id: Record<string, string> = {};
const TODAY = '2026-12-23', FROM = '2026-12-22T19:39:45Z';
const sync = () => asSystem((tx) => syncOrderStock(tx, T.brandId, TODAY)) as Promise<OrderStockResult>;
const order = (n: number, lines: [string, number, string?][], over: Record<string, unknown> = {}) => asSystem((tx) => tx`insert into track.orders ${tx({ brand_id: T.brandId, source: 'shopify', external_id: String(n), order_number: `#${n}`, placed_at: '2026-12-23T08:00:00Z',
  amounts: { total: '1', shipping: '0', tax: '0', taxesIncluded: false, lines: lines.map(([title, quantity, sku]) => ({ title, quantity, sku: sku ?? null, variantId: null, unitPrice: '1', discountedUnitPrice: '1' })) }, ...over } as never)}
  on conflict (brand_id, source, external_id) do update set amounts = excluded.amounts, order_status = excluded.order_status, fulfillment_status = excluded.fulfillment_status, cancelled_at = excluded.cancelled_at`);
/** [gummies available, gummies reserved, resin available, resin reserved] */
const stock = async () => {
  const rows = await asSystem((tx) => tx`select i.sku, b.bucket, sum(b.quantity)::int as n from supply.balances b join supply.items i on i.id = b.item_id where b.brand_id = ${T.brandId} group by 1, 2`);
  const n = (sku: string, bucket: string) => (rows.find((r) => r.sku === sku && r.bucket === bucket)?.n ?? 0) as number;
  return [n('G', 'available'), n('G', 'reserved'), n('R', 'available'), n('R', 'reserved')];
};
const ship = (n: number, over: Record<string, unknown>) => asSystem(async (tx) => {
  const [o] = await tx`select id from track.orders where brand_id = ${T.brandId} and order_number = ${`#${n}`}`;
  await tx`delete from track.shipments where order_id = ${o!.id}`;
  await tx`insert into track.shipments ${tx({ brand_id: T.brandId, order_id: o!.id, tracking_number: `T${n}`, ...over } as never)}`;
});

beforeAll(async () => {
  T = await makeTenant('Order Stock');
  ctx = { brandId: T.brandId, userId: T.userId, today: TODAY };
  await asSystem(async (tx) => {
    await tx`insert into supply.settings (brand_id) values (${T.brandId})`;
    wh = (await tx`insert into supply.warehouses (brand_id, code, name) values (${T.brandId}, 'KHI', 'Karachi') returning id`)[0]!.id;
    for (const [sku, name, kind] of [['G', 'Gummies', 'finished_good'], ['R', 'Resin', 'finished_good'], ['B', 'Bundle', 'bundle']] as const)
      id[sku] = (await tx`insert into supply.items (brand_id, sku, name, kind, base_unit) values (${T.brandId}, ${sku}, ${name}, ${kind}, 'pc') returning id`)[0]!.id;
    // Gummies in two lots, so releases and dispatches must find the right one.
    for (const [sku, qty] of [['G', '3'], ['G', '97'], ['R', '100']] as const) await addStock(tx, ctx, { itemId: id[sku]!, warehouseId: wh, qty, unit: 'pc', reason: 'opening' } as never);
  });
});

describe('stock from Shopify orders', () => {
  it('does nothing until it is turned on, and ignores orders before the start', async () => {
    await order(1003, [['Gummies', 5]], { placed_at: '2026-12-20T08:00:00Z' });
    expect(await sync()).toBe('skipped');
    expect(await asSystem((tx) => queueImports(tx, T.brandId))).toBe(0);
    await asSystem((tx) => setOrderStock(tx, ctx, new Date(FROM)));
    expect(await asSystem((tx) => queueImports(tx, T.brandId))).toBe(1);
    expect(await sync()).toEqual({ reserved: 0, released: 0, shipped: 0, unchanged: 0, review: [] });
    expect(await stock()).toEqual([100, 0, 100, 0]);
  });
  it('reserves a new order once', async () => {
    await order(1005, [['Gummies', 5], ['Anything', 1, 'r']]);
    expect(await sync()).toMatchObject({ reserved: 1, review: [] });
    expect(await sync()).toMatchObject({ reserved: 0, unchanged: 1 });
    expect(await stock()).toEqual([95, 5, 99, 1]);
  });
  it('counts a bundle as its parts, and waits when its contents are not set', async () => {
    await order(1006, [['Bundle', 2]]);
    expect((await sync()).review).toEqual([{ order: '#1006', why: 'the contents of bundle B are not set' }]);
    await asSystem((tx) => setKit(tx, ctx, id.B!, [{ itemId: id.G!, qty: '1' }, { itemId: id.R!, qty: '1' }]));
    expect(await sync()).toMatchObject({ reserved: 1, review: [] });
    expect(await stock()).toEqual([93, 7, 97, 3]);
    await expect(asSystem((tx) => setKit(tx, ctx, id.B!, [{ itemId: id.B!, qty: '1' }]))).rejects.toThrow(/finished products only/);
  });
  it('follows an edit and gives a cancelled order back', async () => {
    await order(1005, [['Gummies', 2]]);
    expect(await sync()).toMatchObject({ released: 1 });
    expect(await stock()).toEqual([96, 4, 98, 2]);
    await order(1006, [['Bundle', 2]], { order_status: 'cancelled', cancelled_at: new Date() });
    expect(await sync()).toMatchObject({ released: 1, review: [] });
    expect(await stock()).toEqual([98, 2, 100, 0]);
  });
  it('takes stock out on dispatch, not on booking, and never restocks a return by itself', async () => {
    await order(1005, [['Gummies', 2]], { fulfillment_status: 'fulfilled' });
    await ship(1005, {});
    expect(await sync()).toMatchObject({ shipped: 0 });
    await ship(1005, { dispatched_at: new Date(), current_status: 'in_transit' });
    expect(await sync()).toMatchObject({ shipped: 1 });
    expect(await stock()).toEqual([98, 0, 100, 0]);
    await ship(1005, { dispatched_at: new Date(), current_status: 'returned_to_origin' });
    expect((await sync()).review[0]).toMatchObject({ order: '#1005', why: expect.stringContaining('returned after dispatch') });
    expect(await stock()).toEqual([98, 0, 100, 0]);
  });
  it('ships an order fulfilled in Shopify without a parcel', async () => {
    await order(1007, [['Bundle', 1]], { fulfillment_status: 'fulfilled' });
    expect(await sync()).toMatchObject({ reserved: 1, shipped: 1 });
    expect(await stock()).toEqual([97, 0, 99, 0]);
  });
  it('changes nothing for an order it cannot fill, and retries it', async () => {
    await order(1008, [['Gummies', 1], ['Resin', 100]]);
    await order(1009, [['Mystery', 1]]);
    const r = await sync();
    expect(r.reserved).toBe(0);
    expect(r.review.map((x) => x.order)).toEqual(['#1005', '#1008', '#1009']);
    expect(await stock()).toEqual([97, 0, 99, 0]);
    const [st] = await asSystem((tx) => tx`select orders_review from supply.settings where brand_id = ${T.brandId}`);
    expect(st!.orders_review).toHaveLength(3);
    await order(1008, [['Resin', 99]]);
    expect(await sync()).toMatchObject({ reserved: 1 });
    expect(await asSystem((tx) => tx`select * from supply.balance_mismatches(${T.brandId})`)).toHaveLength(0);
  });
  it('takes the cost of a lot once, when it was unknown', async () => {
    const [l] = await asSystem((tx) => tx`select id from supply.lots where item_id = ${id.R!}`);
    await expect(asSystem((tx) => setLotCost(tx, ctx, l!.id, '0'))).rejects.toThrow(/above zero/);
    await asSystem((tx) => setLotCost(tx, ctx, l!.id, '1000'));
    expect(await asSystem((tx) => tx`select unit_cost_minor::int as c from supply.lots where id = ${l!.id}`)).toEqual([{ c: 100000 }]);
    await expect(asSystem((tx) => setLotCost(tx, ctx, l!.id, '900'))).rejects.toThrow(/already has a cost/);
  });
  it('is refused for a demo workspace', async () => {
    await asSystem((tx) => tx`update supply.settings set is_demo = true where brand_id = ${T.brandId}`);
    await expect(asSystem((tx) => setOrderStock(tx, ctx, new Date()))).rejects.toThrow(/Demo/);
    expect(await sync()).toBe('skipped');
  });
});

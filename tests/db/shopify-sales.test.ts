/** Shopify orders become sales in the books: once each, matching Shopify's totals, corrected by reversal. */
import { beforeAll, describe, expect, it } from 'vitest';
import { asSystem, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { syncShopifySales, type OrderAmounts, type ShopifySalesResult } from '@/modules/profit/shopify';
import { profitAndLoss, trialBalance } from '@/modules/profit/reports';
import * as svc from '@/modules/profit/service';

let T: Awaited<ReturnType<typeof makeTenant>>;
let ctx: svc.Ctx;
const TODAY = '2026-12-23';
const line = (title: string, unit: string, over: Partial<OrderAmounts['lines'][0]> = {}) => ({ title, sku: null, variantId: null, quantity: 1, unitPrice: unit, discountedUnitPrice: unit, ...over });
const amounts = (total: string, lines: OrderAmounts['lines'], shipping = '200.0'): OrderAmounts => ({ total, shipping, tax: '0.0', taxesIncluded: false, lines });
const order = (n: number, a: OrderAmounts, over: Record<string, unknown> = {}) => asSystem((tx) => tx`insert into track.orders ${tx({ brand_id: T.brandId, source: 'shopify', external_id: String(n), order_number: `#${n}`, currency: 'PKR', placed_at: '2026-12-03T13:37:45Z', amounts: a, ...over } as never)}
  on conflict (brand_id, source, external_id) do update set amounts = excluded.amounts, order_status = excluded.order_status`);
const sync = () => asSystem((tx) => syncShopifySales(tx, T.brandId, TODAY)) as Promise<ShopifySalesResult>;
const sale = async (n: number) => (await asSystem((tx) => tx`select id, number, total_minor::int as total, cost_status, txn_date::text as day from profit.transactions where brand_id = ${T.brandId} and kind = 'sale' and status = 'posted' and external_order_ref = ${`#${n}`}`))[0];
const pnl = () => asSystem((tx) => profitAndLoss(tx, T.brandId, '2026-11-01', '2026-12-31'));

beforeAll(async () => {
  T = await makeTenant('Shopify Sales');
  ctx = { brandId: T.brandId, userId: T.userId, today: TODAY };
});

describe('Shopify sales in the books', () => {
  it('waits until finance is set up', async () => {
    expect(await sync()).toBe('skipped');
    await asSystem((tx) => initializeBrandFinance(tx, T.brandId, 'PKR'));
  });
  it('books each open order once, at Shopify totals, and leaves cancelled orders out', async () => {
    await asSystem((tx) => svc.upsertProduct(tx, ctx, { sku: 'EE-R', name: 'Resin' }));
    await asSystem((tx) => svc.upsertProduct(tx, ctx, { sku: 'EE-G', name: 'Gummies' }));
    await order(1001, amounts('3199.0', [line('Gummies', '2999.0')]), { placed_at: '2026-11-26T20:39:50Z' });
    await order(1002, amounts('3199.0', [line('Shilajit', '2999.0', { sku: 'ee-r' })]));
    await order(1004, amounts('0.0', [line('Resin', '2999.0', { quantity: 0 })], '0.0'), { order_status: 'cancelled' });
    expect(await sync()).toMatchObject({ recorded: 2, review: [] });
    expect(await sync()).toMatchObject({ recorded: 0, replaced: 0, unchanged: 3 });
    expect(await sale(1001)).toMatchObject({ total: 319900, cost_status: 'missing', day: '2026-11-27' }); // Karachi date
    const p = await pnl();
    expect(p).toMatchObject({ netSales: 639800, cogs: 0 });
    expect(p.completeness).toMatchObject({ status: 'provisional', missingCostSales: 2, missingCosts: ['Courier', 'Meta Ads', 'Tax on ads', 'Team', 'Labor', 'Tools and subscriptions'] });
  });
  it('completes a waiting sale when its product cost is entered, by reversal', async () => {
    const [r] = await asSystem((tx) => tx`select id from profit.products where brand_id = ${T.brandId} and sku = 'EE-R'`);
    await asSystem((tx) => svc.setProductCost(tx, ctx, { productId: r!.id, effectiveFrom: '2026-11-01', components: { raw_material: 60000 } }));
    expect(await sync()).toMatchObject({ replaced: 1, unchanged: 2 });
    expect(await sale(1002)).toMatchObject({ total: 319900, cost_status: 'complete' });
    expect(await pnl()).toMatchObject({ netSales: 639800, cogs: 60000 });
    await asSystem((tx) => svc.setProductCost(tx, ctx, { productId: r!.id, effectiveFrom: '2026-11-02', components: { raw_material: 70000 } }));
    expect(await sync()).toMatchObject({ replaced: 0 }); // a known cost never re-prices the past
  });
  it('follows edits, discounts and cancellations', async () => {
    await order(1001, amounts('5898.0', [line('Gummies', '2999.0', { quantity: 2, discountedUnitPrice: '2849.0' })]));
    expect(await sync()).toMatchObject({ replaced: 1, review: [] });
    expect((await sale(1001))!.total).toBe(589800);
    expect((await pnl()).deductions).toBe(30000);
    await order(1001, amounts('0.0', [line('Gummies', '2999.0', { quantity: 0 })], '0.0'), { order_status: 'cancelled' });
    expect(await sync()).toMatchObject({ voided: 1 });
    expect(await sale(1001)).toBeUndefined();
    expect((await pnl()).netSales).toBe(319900);
  });
  it('leaves alone what a person decided, and reports what it cannot book', async () => {
    await asSystem((tx) => svc.recordSale(tx, ctx, { date: '2026-12-03', channel: 'shopify', customerName: 'A', externalOrderRef: '1005', lines: [{ quantity: '1', unitPriceMinor: 100000 }] }));
    await order(1005, amounts('3199.0', [line('Gummies', '2999.0')]));
    await order(1006, amounts('9999.0', [line('Gummies', '2999.0')]));
    await order(1007, amounts('3199.0', [line('Gummies', '2999.0')]), { currency: 'USD' });
    const id = (await sale(1002))!.id;
    await asSystem((tx) => svc.voidTransaction(tx, ctx, id, 'Test order', TODAY));
    const r = await sync();
    expect(r).toMatchObject({ recorded: 0, replaced: 0 });
    expect(r.review).toEqual([{ order: '#1006', why: 'the amounts do not add up to the order total' }, { order: '#1007', why: 'the order is in USD' }]);
    expect(await sale(1002)).toBeUndefined();
  });
  it('does not touch a sale with a payment against it', async () => {
    await order(1008, amounts('3199.0', [line('Gummies', '2999.0')]));
    await sync();
    const s = (await sale(1008))!;
    const [c] = await asSystem((tx) => tx`select party_id from profit.transactions where id = ${s.id}`);
    const [b] = await asSystem((tx) => tx`select id from profit.accounts where brand_id = ${T.brandId} and system_key = 'bank'`);
    await asSystem((tx) => svc.receivePayment(tx, ctx, { date: TODAY, customerId: c!.party_id, moneyAccountId: b!.id, amountMinor: 319900, allocations: [{ documentId: s.id, amountMinor: 319900 }] }));
    await order(1008, amounts('0.0', [line('Gummies', '2999.0', { quantity: 0 })], '0.0'), { order_status: 'cancelled' });
    expect((await sync()).review.map((x) => x.order)).toContain('#1008');
    expect((await sale(1008))!.id).toBe(s.id);
    const tb = await asSystem((tx) => trialBalance(tx, T.brandId, '2026-12-31'));
    expect(JSON.stringify(tb)).toBeTruthy();
  });
});

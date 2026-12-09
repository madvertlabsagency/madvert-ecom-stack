/**
 * Madvert Profit: the first-demonstration data flow as a financial fixture with known expected results.
 * Every expected number below is worked out by hand in docs/profit/FINANCIAL_CALCULATIONS.md (Worked example).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, asSystem, asUser, db, makeTenant } from './helpers';
import { staffAction } from '@/core/db';
import { initializeBrandFinance } from '@/modules/profit/coa';
import * as svc from '@/modules/profit/service';
import { balanceSheet, cashFlow, dashboard, productProfitability, profitAndLoss, trialBalance, vendorBalances, vendorStatement } from '@/modules/profit/reports';

const R = (rupees: number) => rupees * 100; // fixture helper: whole rupees -> paisa
let T: Awaited<ReturnType<typeof makeTenant>>;
let ctx: svc.Ctx;
const ids: Record<string, string> = {};

async function sys<X>(fn: (tx: Parameters<Parameters<typeof asSystem>[0]>[0]) => Promise<X>) { return asSystem(fn); }

beforeAll(async () => {
  T = await makeTenant('Earthly Elementals');
  ctx = { brandId: T.brandId, userId: T.userId };
  await sys(async (tx) => {
    await initializeBrandFinance(tx, T.brandId, 'PKR');
    await initializeBrandFinance(tx, T.brandId, 'PKR'); // idempotent
    const accts = await tx`select id, system_key from profit.accounts where brand_id = ${T.brandId}`;
    for (const a of accts) if (a.system_key) ids[a.system_key] = a.id;
    const cats = await tx`select id, key from profit.categories where brand_id = ${T.brandId}`;
    for (const c of cats) ids[`cat:${c.key}`] = c.id;
  });
});

describe('Madvert Profit: first demonstration flow', () => {
  it('records the whole month and produces the expected statements', async () => {
    await sys(async (tx) => {
      await svc.recordOpeningBalance(tx, ctx, '2026-11-30', { kind: 'money', accountId: ids.bank!, amountMinor: R(500_000) });
      await svc.recordOpeningBalance(tx, ctx, '2026-11-30', { kind: 'money', accountId: ids.cash!, amountMinor: R(20_000) });
      await svc.addCapital(tx, ctx, { date: '2026-12-01', moneyAccountId: ids.bank!, amountMinor: R(1_000_000) });
      ids.hunza = await svc.createParty(tx, ctx, { kind: 'vendor', name: 'Hunza Minerals', vendorType: 'raw_material', paymentTermsDays: 15 });
      ids.meta = await svc.createParty(tx, ctx, { kind: 'vendor', name: 'Meta Platforms', vendorType: 'advertising' });
      ids.bill = await svc.recordBill(tx, ctx, { date: '2026-12-01', vendorId: ids.hunza, lines: [{ categoryId: ids['cat:raw_materials']!, amountMinor: R(300_000) }], paymentStatus: 'unpaid', dueDate: '2026-12-15', reference: 'HM-1001' });
      await svc.paySupplier(tx, ctx, { date: '2026-12-02', vendorId: ids.hunza!, moneyAccountId: ids.bank!, amountMinor: R(120_000), reference: 'IBFT-778' });
      ids.shj = await svc.upsertProduct(tx, ctx, { sku: 'EE-SHJ-30', name: 'Pure Himalayan Shilajit Resin 30 g' });
      await svc.setProductCost(tx, ctx, { productId: ids.shj, effectiveFrom: '2026-12-01', components: { raw_material: R(1_200), packaging: R(150), lab_testing: R(50) } });
      ids.sale1 = await svc.recordSale(tx, ctx, { date: '2026-12-03', channel: 'whatsapp', customerName: 'Ayesha', lines: [{ productId: ids.shj, quantity: '10', unitPriceMinor: R(3_000), discountMinor: R(1_000) }], shippingMinor: R(2_000), externalOrderRef: '#1042' });
      ids.sale2 = await svc.recordSale(tx, ctx, { date: '2026-12-03', channel: 'walk_in', lines: [{ productId: ids.shj, quantity: '2', unitPriceMinor: R(3_000) }], paidNowMinor: R(6_000), moneyAccountId: ids.cash, paymentMethod: 'cash' });
      ids.ads = await svc.recordBill(tx, ctx, { date: '2026-12-04', vendorId: ids.meta, lines: [{ categoryId: ids['cat:meta_ads']!, amountMinor: R(15_000) }], paymentStatus: 'unpaid' });
      await svc.paySupplier(tx, ctx, { date: '2026-12-05', vendorId: ids.meta!, moneyAccountId: ids.bank!, amountMinor: R(15_000) });
      await svc.recordBill(tx, ctx, { date: '2026-12-05', lines: [{ categoryId: ids['cat:courier_delivery']!, amountMinor: R(3_500) }], paymentStatus: 'paid', moneyAccountId: ids.bank });
      const [line] = await tx`select id from profit.transaction_lines where transaction_id = ${ids.sale1}`;
      await svc.recordReturn(tx, ctx, { date: '2026-12-06', saleId: ids.sale1, returnType: 'rto', settlement: 'reduce_receivable',
        lines: [{ saleLineId: line!.id, quantity: '1', refundMinor: R(2_900), condition: 'resalable' }, { saleLineId: line!.id, quantity: '1', refundMinor: R(2_900), condition: 'damaged' }] });
      await svc.recordBill(tx, ctx, { date: '2026-12-06', lines: [{ categoryId: ids['cat:rto_charges']!, amountMinor: R(250) }], paymentStatus: 'paid', moneyAccountId: ids.bank });
      const [{ id: ayesha }] = await tx`select id from profit.parties where brand_id = ${T.brandId} and name = 'Ayesha'` as unknown as [{ id: string }];
      ids.ayesha = ayesha;
      await svc.receivePayment(tx, ctx, { date: '2026-12-07', customerId: ayesha, moneyAccountId: ids.bank!, amountMinor: R(25_200) });
      await svc.recordStockLoss(tx, ctx, { date: '2026-12-07', lines: [{ productId: ids.shj, quantity: '1', condition: 'damaged' }], reason: 'Jar cracked in storage' });
    });

    await sys(async (tx) => {
      const p = await profitAndLoss(tx, T.brandId, '2026-12-01', '2026-12-31');
      expect(p.grossSales).toBe(R(38_000));
      expect(p.deductions).toBe(R(6_800));
      expect(p.netSales).toBe(R(31_200));
      expect(p.cogs).toBe(R(14_000));
      expect(p.grossProfit).toBe(R(17_200));
      expect(p.totalVariable).toBe(R(21_550)); // ads 15,000 + courier 3,750 + write-offs 2,800
      expect(p.contributionProfit).toBe(R(-4_350));
      expect(p.netProfit).toBe(R(-4_350));
      expect(p.grossMarginBp).toBe(5513);
      expect(p.completeness.status).toBe('unreconciled');

      const b = await balanceSheet(tx, T.brandId, '2026-12-31');
      expect(b.balanced).toBe(true);
      expect(b.totalAssets).toBe(R(1_695_650));
      expect(b.totalLiabilities).toBe(R(180_000));
      expect(b.totalEquity).toBe(R(1_515_650));
      const money = b.assets.find((g) => g.group === 'money')!;
      expect(money.lines.find((l) => l.key === 'bank')!.amount).toBe(R(1_386_450));
      expect(money.lines.find((l) => l.key === 'cash')!.amount).toBe(R(26_000));
      expect(b.assets.find((g) => g.group === 'inventory')!.total).toBe(R(283_200));

      const tb = await trialBalance(tx, T.brandId, '2026-12-31');
      expect(tb.balanced).toBe(true);

      const v = await vendorBalances(tx, T.brandId);
      expect(v.find((x) => x.name === 'Hunza Minerals')).toMatchObject({ purchased: R(300_000), paid: R(120_000), outstanding: R(180_000), nextDue: '2026-12-15' });
      expect(v.find((x) => x.name === 'Meta Platforms')).toMatchObject({ outstanding: 0, paid: R(15_000) });
      const st = await vendorStatement(tx, T.brandId, ids.hunza!);
      expect(st.at(-1)!.balance).toBe(R(180_000));

      const cf = await cashFlow(tx, T.brandId, '2026-12-01', '2026-12-31');
      expect(cf.opening).toBe(R(520_000));
      expect(cf.closing).toBe(R(1_412_450));
      expect(cf.reconciles).toBe(true);
      expect(cf.sections.financing.inflow).toBe(R(1_000_000));

      const prod = await productProfitability(tx, T.brandId, '2026-12-01', '2026-12-31');
      // revenue 29,000 + 6,000 - 5,800 refunds; cost 14,000 + 2,800 - 1,400 restocked; damage loss 1,400
      expect(prod[0]).toMatchObject({ sku: 'EE-SHJ-30', qtySold: 12, qtyReturned: 2, revenue: R(29_200), cost: R(15_400), returnLoss: R(1_400), grossProfit: R(12_400) });

      const d = await dashboard(tx, T.brandId, '2026-12-01', '2026-12-31', '2026-12-31');
      expect(d.moneyAvailable).toBe(R(1_412_450));
      expect(d.moneyWeOwe).toBe(R(180_000));
      expect(d.moneyOwedToUs).toBe(0);
      expect(d.inventoryValue).toBe(R(283_200));
      expect(d.balanced).toBe(true);
    });
  });

  it('does not double-post a repeated submission (idempotency key)', async () => {
    const a = await sys((tx) => svc.addCapital(tx, ctx, { date: '2026-12-08', moneyAccountId: ids.bank!, amountMinor: R(1), idempotencyKey: 'form-abc' }));
    const b = await sys((tx) => svc.addCapital(tx, ctx, { date: '2026-12-08', moneyAccountId: ids.bank!, amountMinor: R(1), idempotencyKey: 'form-abc' }));
    expect(b).toBe(a);
    const [n] = await db()`select count(*)::int as n from profit.transactions where brand_id = ${T.brandId} and idempotency_key = 'form-abc'`;
    expect(n!.n).toBe(1);
  });

  it('blocks a second sale for the same Shopify order', async () => {
    await expect(sys((tx) => svc.recordSale(tx, ctx, { date: '2026-12-08', channel: 'shopify', customerName: 'Ayesha', lines: [{ productId: ids.shj, quantity: '1', unitPriceMinor: R(3_000) }], externalOrderRef: '#1042' })))
      .rejects.toThrow(/already recorded as sale S-0001/);
  });

  it('keeps historical cost when the product cost changes later', async () => {
    await sys(async (tx) => {
      await svc.setProductCost(tx, ctx, { productId: ids.shj!, effectiveFrom: '2026-12-10', components: { raw_material: R(1_500), packaging: R(150) } });
      const [l] = await tx`select unit_cost_minor from profit.transaction_lines where transaction_id = ${ids.sale1}`;
      expect(Number(l!.unit_cost_minor)).toBe(R(1_400));
      expect(await svc.unitCostAsOf(tx, T.brandId, ids.shj!, '2026-12-09')).toBe(R(1_400));
      expect(await svc.unitCostAsOf(tx, T.brandId, ids.shj!, '2026-12-10')).toBe(R(1_650));
      expect(await svc.unitCostAsOf(tx, T.brandId, ids.shj!, '2026-11-01')).toBeNull();
    });
  });

  it('marks profit provisional when a product has no cost (missing is not zero)', async () => {
    await sys(async (tx) => {
      const gum = await svc.upsertProduct(tx, ctx, { sku: 'EE-GUM-60', name: 'Shilajit Gummies' });
      const id = await svc.recordSale(tx, ctx, { date: '2026-12-20', channel: 'instagram', lines: [{ productId: gum, quantity: '1', unitPriceMinor: R(2_500) }], paidNowMinor: R(2_500), moneyAccountId: ids.wallet });
      const [t] = await tx`select cost_status from profit.transactions where id = ${id}`;
      expect(t!.cost_status).toBe('missing');
      const p = await profitAndLoss(tx, T.brandId, '2026-12-20', '2026-12-20');
      expect(p.completeness.status).toBe('provisional');
      expect(p.cogs).toBe(0);
      await expect(svc.recordStockLoss(tx, ctx, { date: '2026-12-20', lines: [{ productId: gum, quantity: '1', condition: 'lost' }] })).rejects.toThrow(/Add a product cost first/);
    });
  });

  it('converts a USD Meta bill and books the settlement difference as a currency loss', async () => {
    await sys(async (tx) => {
      const bill = await svc.recordBill(tx, ctx, { date: '2026-12-11', vendorId: ids.meta, currency: 'USD', fxRate: '280', lines: [{ categoryId: ids['cat:meta_ads']!, amountMinor: 100_00 }], paymentStatus: 'unpaid' });
      const [t] = await tx`select total_minor, original_total_minor from profit.transactions where id = ${bill}`;
      expect(Number(t!.total_minor)).toBe(R(28_000));
      expect(Number(t!.original_total_minor)).toBe(100_00);
      await svc.paySupplier(tx, ctx, { date: '2026-12-12', vendorId: ids.meta!, moneyAccountId: ids.bank!, amountMinor: R(28_500), allocations: [{ documentId: bill, amountMinor: R(28_500), settleInFull: true }] });
      const p = await profitAndLoss(tx, T.brandId, '2026-12-11', '2026-12-12');
      expect(p.operatingExpenses.find((l) => l.key === 'fx')!.amount).toBe(R(500));
      expect(p.variableCosts.find((l) => l.key === 'advertising')!.amount).toBe(R(28_000));
      expect((await vendorBalances(tx, T.brandId)).find((v) => v.name === 'Meta Platforms')!.outstanding).toBe(0);
    });
  });

  it('corrects by reversal, never by deleting; refuses to void a sale with returns', async () => {
    await sys(async (tx) => {
      await expect(svc.voidTransaction(tx, ctx, ids.sale1!, 'wrong', '2026-12-08')).rejects.toThrow(/Void those first/);
      const id = await svc.addCapital(tx, ctx, { date: '2026-12-09', moneyAccountId: ids.bank!, amountMinor: R(999) });
      await svc.voidTransaction(tx, ctx, id, 'Typed the wrong amount', '2026-12-09');
      const entries = await tx`select debit_minor, credit_minor from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id where e.transaction_id = ${id}`;
      expect(entries).toHaveLength(4);
      const bal = (await balanceSheet(tx, T.brandId, '2026-12-31'));
      expect(bal.balanced).toBe(true);
    });
  });

  it('the database rejects unbalanced entries, edits of posted lines, and posting into a closed period', async () => {
    await expect(sys(async (tx) => {
      const [e] = await tx`insert into profit.journal_entries (brand_id, entry_number, entry_date, description) values (${T.brandId}, 99999, '2026-12-01', 'bad') returning id`;
      await tx`insert into profit.journal_lines (entry_id, brand_id, account_id, debit_minor) values (${e!.id}, ${T.brandId}, ${ids.bank!}, 100)`;
      await tx`insert into profit.journal_lines (entry_id, brand_id, account_id, credit_minor) values (${e!.id}, ${T.brandId}, ${ids.cash!}, 99)`;
    })).rejects.toThrow(/not balanced/);
    await expect(sys((tx) => tx`update profit.journal_lines set debit_minor = debit_minor + 1 where brand_id = ${T.brandId}`)).rejects.toThrow(/cannot be edited/);
    await expect(sys((tx) => tx`delete from profit.journal_entries where brand_id = ${T.brandId}`)).rejects.toThrow(/cannot be deleted/);
    await sys((tx) => svc.closeBooks(tx, ctx, '2026-11-30', 'November closed'));
    await expect(sys((tx) => svc.addCapital(tx, ctx, { date: '2026-11-15', moneyAccountId: ids.bank!, amountMinor: R(1) }))).rejects.toThrow(/books are closed/);
    await sys((tx) => svc.closeBooks(tx, ctx, null, 'reopen for test'));
  });
});

describe('Madvert Profit: access control', () => {
  it('finance data is invisible to other organizations and to non-finance roles', async () => {
    const other = await makeTenant('Markhor Patches');
    await asUser(other.userId, async (tx) => {
      expect(await tx`select id from profit.transactions where brand_id = ${T.brandId}`).toHaveLength(0);
      expect(await tx`select id from profit.journal_lines where brand_id = ${T.brandId}`).toHaveLength(0);
    });
    const viewer = await addMember(T.orgId, 'viewer');
    const ops = await addMember(T.orgId, 'operations');
    const fin = await addMember(T.orgId, 'finance');
    for (const u of [viewer, ops]) await asUser(u, async (tx) => expect(await tx`select id from profit.transactions where brand_id = ${T.brandId}`).toHaveLength(0));
    await asUser(fin, async (tx) => expect((await tx`select id from profit.transactions where brand_id = ${T.brandId}`).length).toBeGreaterThan(5));
    await expect(staffAction(viewer, T.brandId, 'finance', async () => 1)).rejects.toThrow(/permission/);
    await expect(staffAction(other.userId, T.brandId, 'finance', async () => 1)).rejects.toThrow(/permission/);
    // No direct writes for staff sessions, even finance: everything goes through the server operations.
    await expect(asUser(fin, (tx) => tx`insert into profit.parties (brand_id, kind, name) values (${T.brandId}, 'vendor', 'X')`)).rejects.toThrow(/permission denied/);
  });
});

describe('Inventory adjustments from Madvert Supply (supply.finance.v1)', () => {
  it('writes off materials and capitalises production cost, idempotently, and voids cleanly', async () => {
    const U = await makeTenant('Supply Adjustments');
    const c = { brandId: U.brandId, userId: U.userId };
    await sys(async (tx) => {
      await initializeBrandFinance(tx, U.brandId, 'PKR');
      const acct = Object.fromEntries((await tx`select system_key, id from profit.accounts where brand_id = ${U.brandId} and system_key is not null`).map((r) => [r.system_key, r.id]));
      const cat = Object.fromEntries((await tx`select key, id from profit.categories where brand_id = ${U.brandId}`).map((r) => [r.key, r.id]));
      await svc.recordBill(tx, c, { date: '2026-12-01', lines: [{ categoryId: cat.raw_materials!, amountMinor: R(50_000) }], paymentStatus: 'paid', moneyAccountId: acct.bank });
      const labourCat = (await tx`select id from profit.categories where brand_id = ${U.brandId} and treatment = 'expense' and account_id = ${acct.salaries!} limit 1`)[0]!.id as string;
      await svc.recordBill(tx, c, { date: '2026-12-02', lines: [{ categoryId: labourCat, amountMinor: R(8_000) }], paymentStatus: 'paid', moneyAccountId: acct.bank });

      const w = { date: '2026-12-03', adjustment: 'write_off' as const, amountMinor: R(2_500), reason: 'Moringa batch failed QC', sourceSystem: 'supply' as const, sourceRef: 'req-1' };
      const w1 = await svc.recordInventoryAdjustment(tx, c, w);
      expect(await svc.recordInventoryAdjustment(tx, c, w)).toBe(w1); // replayed request is not posted twice
      const cap = await svc.recordInventoryAdjustment(tx, c, { date: '2026-12-04', adjustment: 'capitalise', amountMinor: R(8_000), categoryId: labourCat, reason: 'Batch B-1 labour', sourceSystem: 'supply', sourceRef: 'req-2' });
      await expect(svc.recordInventoryAdjustment(tx, c, { date: '2026-12-04', adjustment: 'capitalise', amountMinor: R(1), categoryId: cat.raw_materials!, reason: 'wrong' })).rejects.toThrow(/expenses/);

      let b = await balanceSheet(tx, U.brandId, '2026-12-31');
      expect(b.balanced).toBe(true);
      expect(b.assets.find((g) => g.group === 'inventory')!.total).toBe(R(50_000 - 2_500 + 8_000));
      let p = await profitAndLoss(tx, U.brandId, '2026-12-01', '2026-12-31');
      expect(p.netProfit).toBe(R(-2_500)); // labour moved into stock; only the write-off hits profit

      await svc.voidTransaction(tx, c, cap, 'Wrong batch', '2026-12-05');
      b = await balanceSheet(tx, U.brandId, '2026-12-31');
      expect(b.assets.find((g) => g.group === 'inventory')!.total).toBe(R(47_500));
      p = await profitAndLoss(tx, U.brandId, '2026-12-01', '2026-12-31');
      expect(p.netProfit).toBe(R(-10_500));
      expect((await tx`select source_system from profit.transactions where id = ${w1}`)[0]!.source_system).toBe('supply');
    });
  });
});

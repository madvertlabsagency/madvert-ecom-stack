/**
 * Madvert Supply: the demo workspace and the first-demonstration flow, with hand-checked expected quantities.
 * The key invariant: a unit is in exactly one state (not dispatched, in transit, quality hold, available, reserved,
 * wip, damaged) at any time, and balances always equal the sum of the movement ledger.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, asSystem, asUser, db, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { q } from '@/modules/supply/qty';
import { seedDemo, resetDemo } from '@/modules/supply/demo';
import { pipeline, replenishmentPlan, dashboard } from '@/modules/supply/insight';
import * as proc from '@/modules/supply/procurement';
import * as ops from '@/modules/supply/operations';
import * as prod from '@/modules/supply/production';
import { sendToProfit, refreshFinanceStatuses } from '@/modules/supply/finance';
import { supplyAction, type Ctx } from '@/modules/supply/access';

let T: Awaited<ReturnType<typeof makeTenant>>;
let ctx: Ctx;
let ids: Awaited<ReturnType<typeof seedDemo>>;
const TODAY = '2026-12-09';
const sys = asSystem;
const row = async (sku: string, wh?: string) => {
  const p = await sys((tx) => pipeline(tx, T.brandId, wh ?? null));
  return p.find((x) => x.sku === sku)!;
};
const mismatches = () => sys(async (tx) => tx`select * from supply.balance_mismatches(${T.brandId})`);

beforeAll(async () => {
  T = await makeTenant('EE Supply Demo');
  ctx = { brandId: T.brandId, userId: T.userId, today: TODAY };
  await sys(async (tx) => {
    await tx`update core.brands set is_demo = true where id = ${T.brandId}`;
    await initializeBrandFinance(tx, T.brandId, 'PKR');
    ids = await seedDemo(tx, ctx);
  });
});

describe('demo workspace', () => {
  it('matches the briefed stock figures in Karachi and Chitral', async () => {
    const K = ids.warehouses.KHI!, C = ids.warehouses.CHT!;
    expect((await row('RM-SHI-001', K)).available).toBe(12000);
    expect((await row('RM-MOR-001', K)).available).toBe(20000);
    expect((await row('PK-JAR-001', K)).available).toBe(500);
    expect((await row('PK-JAR-001', K)).damaged).toBe(20);
    expect((await row('PK-SPN-001', K)).available).toBe(450);
    expect((await row('PK-STK-001', K)).available).toBe(600);
    expect((await row('PK-BOX-001', K)).available).toBe(350);
    expect((await row('PK-SEL-001', K)).available).toBe(1000);
    expect((await row('PK-PCH-001', K)).available).toBe(400);
    expect((await row('PK-PCH-001', K)).quality_hold).toBe(500);
    expect((await row('PK-LBL-001', K)).available).toBe(450);
    expect((await row('PK-CTN-001', K)).available).toBe(300);
    expect((await row('FG-GUM-001', K)).available).toBe(100);
    expect((await row('FG-MOR-100', K)).available).toBe(80);
    expect((await row('RM-SHI-001', C)).available).toBe(25000);
    expect((await row('RM-MOR-001', C)).available).toBe(40000);
  });

  it('keeps the finished Shilajit pipeline mutually exclusive', async () => {
    const s = await row('FG-SHJ-030', ids.warehouses.KHI);
    expect(s.on_hand).toBe(150);
    expect(s.reserved).toBe(20);
    expect(s.available).toBe(130);
    expect(s.own_in_transit).toBe(200);   // transfer from Chitral, not available yet
    expect(s.in_production).toBe(300);    // confirmed replenishment batch, not started
    expect(s.on_order).toBe(0);
    const all = await row('FG-SHJ-030');
    expect(all.available + all.reserved + all.own_in_transit).toBe(350); // Chitral's 200 left Chitral when dispatched
  });

  it('shows the raw material shipment in transit and the sample POs in the right states', async () => {
    const shi = await row('RM-SHI-001');
    expect(shi.supplier_in_transit).toBe(10000);
    expect(shi.on_order).toBe(0);
    const stk = await row('PK-STK-001');
    expect(stk.supplier_in_transit).toBe(600);
    expect((await row('PK-SPN-001')).on_order).toBe(1000);
    expect((await row('PK-BOX-001')).on_order).toBe(500);
    expect((await row('FG-GUM-001')).on_order).toBe(500);
    const st = await sys((tx) => tx`select p.number, p.status from supply.purchase_orders p where p.brand_id = ${T.brandId} order by number`);
    expect(st.map((x) => x.status)).toEqual(['dispatched', 'sent', 'confirmed', 'partially_received', 'in_production', 'sent', 'received']);
    expect(await mismatches()).toHaveLength(0);
  });

  it('cannot stock a planned warehouse and keeps UAE empty', async () => {
    const u = await sys((tx) => pipeline(tx, T.brandId, ids.warehouses.UAE));
    expect(u.every((x) => x.on_hand === 0)).toBe(true);
    await expect(sys((tx) => ops.addStock(tx, ctx, { itemId: ids.items['FG-SHJ-030']!, warehouseId: ids.warehouses.UAE!, qty: '5', unit: 'pc', reason: 'found' }))).rejects.toThrow(/only planned/);
  });
});

describe('first demonstration flow', () => {
  it('orders raw Shilajit and Moringa, receives part, inspects, and only accepted stock becomes available', async () => {
    const K = ids.warehouses.KHI!;
    const before = await row('RM-SHI-001', K);
    const poId = await sys((tx) => proc.createPurchaseOrder(tx, ctx, { supplierId: ids.suppliers['Jahangeer Bhai']!, warehouseId: K, orderDate: TODAY, expectedDelivery: '2026-12-20', transportMinor: 300000,
      lines: [{ itemId: ids.items['RM-SHI-001']!, qty: '5', unit: 'kg', price: '12000' }, { itemId: ids.items['RM-MOR-001']!, qty: '10', unit: 'kg', price: '1500' }], idempotencyKey: 'test-po-1' }));
    expect(await sys((tx) => proc.createPurchaseOrder(tx, ctx, { supplierId: ids.suppliers['Jahangeer Bhai']!, warehouseId: K, orderDate: TODAY, lines: [{ itemId: ids.items['RM-SHI-001']!, qty: '5', unit: 'kg', price: '12000' }], idempotencyKey: 'test-po-1' }))).toBe(poId);
    const [po] = await sys((tx) => tx`select subtotal_minor, total_minor from supply.purchase_orders where id = ${poId}`);
    expect(Number(po!.subtotal_minor)).toBe(7_500_000); // 60,000 + 15,000 PKR
    expect(Number(po!.total_minor)).toBe(7_800_000);
    await expect(sys((tx) => proc.recordDispatch(tx, ctx, { purchaseOrderId: poId, dispatchedOn: TODAY, lines: [] as never }))).rejects.toThrow();
    await sys((tx) => proc.submitPurchaseOrder(tx, ctx, poId));
    await sys((tx) => proc.approvePurchaseOrder(tx, ctx, poId));
    const lines = await sys((tx) => tx`select id from supply.purchase_order_lines where purchase_order_id = ${poId} order by line_no`);
    // Partial dispatch: 2 kg of 5 kg Shilajit, all Moringa.
    const shipId = await sys((tx) => proc.recordDispatch(tx, ctx, { purchaseOrderId: poId, dispatchedOn: TODAY, expectedArrival: '2026-12-13', transportMinor: 100000,
      lines: [{ poLineId: lines[0]!.id, qty: '2', unit: 'kg' }, { poLineId: lines[1]!.id, qty: '10', unit: 'kg' }] }));
    let shi = await row('RM-SHI-001', K);
    expect(shi.on_order - before.on_order).toBe(3000);
    expect(shi.supplier_in_transit - before.supplier_in_transit).toBe(2000);
    expect(shi.available).toBe(before.available); // on hand unchanged by dispatch
    await expect(sys((tx) => proc.recordDispatch(tx, ctx, { purchaseOrderId: poId, dispatchedOn: TODAY, lines: [{ poLineId: lines[0]!.id, qty: '3.5', unit: 'kg' }] }))).rejects.toThrow(/outstanding/);
    // Receive 1.8 kg good + 0.2 kg damaged on arrival; 10 kg Moringa.
    const sl = await sys((tx) => tx`select id, item_id from supply.shipment_lines where shipment_id = ${shipId} order by item_id = ${ids.items['RM-SHI-001']!} desc`);
    const grn = await sys((tx) => proc.receiveShipment(tx, ctx, { shipmentId: shipId, receivedOn: TODAY, lines: [
      { shipmentLineId: sl[0]!.id, received: '1800', damaged: '200', supplierLot: 'JB-SHI-1225' }, { shipmentLineId: sl[1]!.id, received: '10000' }] }));
    shi = await row('RM-SHI-001', K);
    expect(shi.supplier_in_transit - before.supplier_in_transit).toBe(0);
    expect(shi.quality_hold - before.quality_hold).toBe(1800);
    expect(shi.available).toBe(before.available); // not available until inspected
    await expect(sys((tx) => proc.receiveShipment(tx, ctx, { shipmentId: shipId, receivedOn: TODAY, lines: [{ shipmentLineId: sl[0]!.id, received: '1' }] }))).rejects.toThrow(/already been received/);
    // Landed cost: transport 1,000 PKR over dispatched value (24,000 + 15,000) -> Shilajit share 615.38 PKR over 2,000 g
    const [lot] = await sys((tx) => tx`select l.unit_cost_minor::text as c from supply.grn_lines g join supply.lots l on l.id = g.lot_id where g.grn_id = ${grn} and g.item_id = ${ids.items['RM-SHI-001']!}`);
    expect(Number(lot!.c)).toBeCloseTo(1200 + 61538.461538 / 2000, 4);
    // Inspect: accept 1,700 g, reject 100 g.
    const [ins] = await sys((tx) => tx`select i.id from supply.inspections i join supply.grn_lines g on g.lot_id = i.lot_id where g.grn_id = ${grn} and g.item_id = ${ids.items['RM-SHI-001']!}`);
    await expect(sys((tx) => proc.decideInspection(tx, ctx, { inspectionId: ins!.id, decision: 'partial', accepted: '1700', rejected: '100' }))).rejects.toThrow(/reason/);
    await sys((tx) => proc.decideInspection(tx, ctx, { inspectionId: ins!.id, decision: 'partial', accepted: '1700', rejected: '100', rejectionReason: 'Moisture above sample spec' }));
    shi = await row('RM-SHI-001', K);
    expect(shi.available - before.available).toBe(1700);
    expect(shi.damaged - before.damaged).toBe(100);
    expect(shi.quality_hold).toBe(before.quality_hold);
    const [pl] = await sys((tx) => tx`select qty_ordered::float8 o, qty_dispatched::float8 d, qty_received::float8 r, qty_accepted::float8 a, qty_rejected::float8 x from supply.purchase_order_lines where id = ${lines[0]!.id}`);
    expect(pl).toEqual({ o: 5000, d: 2000, r: 1800, a: 1700, x: 100 });
    const [p2] = await sys((tx) => tx`select status from supply.purchase_orders where id = ${poId}`);
    expect(p2!.status).toBe('partially_received');
    expect(await mismatches()).toHaveLength(0);
  });

  it('sends accepted goods to Madvert Profit as a pending bill, once', async () => {
    const reqs = await sys((tx) => tx`select id, kind, amount_minor from supply.finance_requests where brand_id = ${T.brandId} and kind = 'goods_received' and status = 'pending' order by created_at`);
    expect(reqs.length).toBeGreaterThan(0);
    const txn = await supplyAction(T.userId, T.brandId, 'finance', (tx) => sendToProfit(tx, ctx, reqs[0]!.id));
    const [t] = await sys((tx) => tx`select status, total_minor, kind, idempotency_key from profit.transactions where id = ${txn}`);
    expect(t).toMatchObject({ status: 'pending_approval', kind: 'purchase', idempotency_key: `supply:${reqs[0]!.id}` });
    expect(Number(t!.total_minor)).toBe(Number(reqs[0]!.amount_minor));
    await expect(supplyAction(T.userId, T.brandId, 'finance', (tx) => sendToProfit(tx, ctx, reqs[0]!.id))).rejects.toThrow(/sent/);
    const [j] = await sys((tx) => tx`select count(*)::int n from profit.journal_entries where transaction_id = ${txn}`);
    expect(j!.n).toBe(0); // nothing posted until Profit approves
    await sys((tx) => refreshFinanceStatuses(tx, T.brandId));
  });

  it('identifies the bottleneck, produces a Shilajit batch, and releases it only after QC', async () => {
    const K = ids.warehouses.KHI!;
    const bom = await sys((tx) => prod.activeBom(tx, T.brandId, ids.items['FG-SHJ-030']!));
    const cap = await sys((tx) => prod.capacityAt(tx, T.brandId, K, bom!.id, q('400')));
    // Raw Shilajit 13,700 g / 40 g = 342 jars; jars 500, spoons 450, stickers 600, boxes 350, seals 1,000
    expect(cap.maxUnits).toBe(q('342'));
    expect(cap.limiting).toEqual(['RM-SHI-001']);
    const box = cap.rows.find((r) => r.sku === 'PK-BOX-001')!;
    expect(box.shortage).toBe(q('50'));
    const before = await row('FG-SHJ-030', K);
    const mo = await sys((tx) => prod.createProductionOrder(tx, ctx, { itemId: ids.items['FG-SHJ-030']!, warehouseId: K, qty: '100' }));
    await expect(sys((tx) => prod.reserveMaterials(tx, ctx, mo))).rejects.toThrow(/Approve/);
    await sys((tx) => prod.approveProduction(tx, ctx, mo));
    await sys((tx) => prod.reserveMaterials(tx, ctx, mo));
    const raw = await row('RM-SHI-001', K);
    expect(raw.reserved).toBe(4000);
    await sys((tx) => prod.startProduction(tx, ctx, mo));
    expect((await row('RM-SHI-001', K)).wip).toBe(4000);
    expect((await row('RM-SHI-001', K)).reserved).toBe(0);
    // Actual: 3,900 g raw used (100 g back), 98 good jars, 2 rejected; jars consumed 100.
    const lot = await sys((tx) => prod.completeProduction(tx, ctx, { productionOrderId: mo, goodQty: '98', rejectedQty: '2', laborMinor: 500000, expiryDate: '2028-12-01',
      consumed: { [ids.items['RM-SHI-001']!]: '3900' } }));
    const after = await row('RM-SHI-001', K);
    expect(after.wip).toBe(0);
    expect(after.available).toBe(raw.available + 100); // leftover returned
    const fg = await row('FG-SHJ-030', K);
    expect(fg.quality_hold - before.quality_hold).toBe(98);
    expect(fg.available).toBe(before.available);
    const [l] = await sys((tx) => tx`select unit_cost_minor::float8 c from supply.lots where id = ${lot}`);
    // material: 3,900 g raw at cost + 100 × (jar 9,000 + spoon 2,000 + sticker 1,500 + box 6,500 + seal 500) paisa; + labour 5,000 PKR; / 98
    expect(l!.c).toBeGreaterThan(0);
    const [ins] = await sys((tx) => tx`select id from supply.inspections where lot_id = ${lot}`);
    const qc = await addMember(T.orgId, 'viewer');
    await expect(supplyAction(qc, T.brandId, 'quality', (tx) => proc.decideInspection(tx, { ...ctx, userId: qc }, { inspectionId: ins!.id, decision: 'approved' }))).rejects.toThrow(/permission/);
    await sys(async (tx) => { await tx`insert into supply.role_grants (brand_id, user_id, role) values (${T.brandId}, ${qc}, 'quality_controller')`; });
    await supplyAction(qc, T.brandId, 'quality', (tx) => proc.decideInspection(tx, { ...ctx, userId: qc }, { inspectionId: ins!.id, decision: 'approved' }));
    expect((await row('FG-SHJ-030', K)).available - before.available).toBe(98);
    const [o] = await sys((tx) => tx`select status from supply.production_orders where id = ${mo}`);
    expect(o!.status).toBe('released');
    const gen = await sys((tx) => tx`select count(*)::int n from supply.lot_links where child_lot_id = ${lot}`);
    expect(gen[0]!.n).toBeGreaterThanOrEqual(6);
    expect(await mismatches()).toHaveLength(0);
  });

  it('transfers between warehouses: source drops at dispatch, destination gains only on receipt', async () => {
    const K = ids.warehouses.KHI!, C = ids.warehouses.CHT!;
    const c0 = await row('RM-SHI-001', C), k0 = await row('RM-SHI-001', K);
    const t = await sys((tx) => ops.createTransfer(tx, ctx, { fromWarehouseId: C, toWarehouseId: K, lines: [{ itemId: ids.items['RM-SHI-001']!, qty: '5', unit: 'kg' }] }));
    await expect(sys((tx) => ops.dispatchTransfer(tx, ctx, t, TODAY))).rejects.toThrow(/Approve/);
    await sys((tx) => ops.approveTransfer(tx, ctx, t));
    await sys((tx) => ops.dispatchTransfer(tx, ctx, t, TODAY));
    expect((await row('RM-SHI-001', C)).available).toBe(c0.available - 5000);
    expect((await row('RM-SHI-001', K)).own_in_transit).toBe(k0.own_in_transit + 5000);
    expect((await row('RM-SHI-001', K)).available).toBe(k0.available);
    const [tl] = await sys((tx) => tx`select id from supply.transfer_lines where transfer_id = ${t}`);
    await sys((tx) => ops.receiveTransfer(tx, ctx, { transferId: t, receivedOn: TODAY, lines: [{ lineId: tl!.id, received: '4950', missing: '50' }] }));
    const k1 = await row('RM-SHI-001', K);
    expect(k1.available).toBe(k0.available + 4950);
    expect(k1.own_in_transit).toBe(k0.own_in_transit);
    expect(k1.damaged).toBe(k0.damaged + 50); // missing goes to a damage record awaiting approval
    expect(await mismatches()).toHaveLength(0);
  });

  it('records damage, writes it off on approval and asks Profit to book the loss', async () => {
    const K = ids.warehouses.KHI!;
    const j0 = await row('PK-JAR-001', K);
    const [d] = await sys((tx) => ops.reportDamage(tx, ctx, { itemId: ids.items['PK-JAR-001']!, warehouseId: K, qty: '5', unit: 'pc', reason: 'broken' }));
    expect((await row('PK-JAR-001', K)).available).toBe(j0.available - 5);
    await sys((tx) => ops.decideDamage(tx, ctx, d!, 'approve'));
    const j1 = await row('PK-JAR-001', K);
    expect(j1.damaged).toBe(j0.damaged);
    expect(j1.on_hand).toBe(j0.on_hand - 5);
    const [r] = await sys((tx) => tx`select amount_minor from supply.finance_requests where source_id = ${d!} and kind = 'write_off'`);
    expect(Number(r!.amount_minor)).toBe(5 * 9000);
    const [req] = await sys((tx) => tx`select id from supply.finance_requests where source_id = ${d!} and kind = 'write_off'`);
    const txn = await supplyAction(T.userId, T.brandId, 'finance', (tx) => sendToProfit(tx, ctx, req!.id));
    const [pt] = await sys((tx) => tx`select kind, status, total_minor, source_system, source_ref from profit.transactions where id = ${txn}`);
    expect(pt).toMatchObject({ kind: 'cost_adjustment', status: 'posted', source_system: 'supply', source_ref: req!.id });
    expect(Number(pt!.total_minor)).toBe(45_000);
    const [st] = await sys((tx) => tx`select status from supply.finance_requests where id = ${req!.id}`);
    expect(st!.status).toBe('accepted');
  });

  it('never lets two reservations take the same last units', async () => {
    const K = ids.warehouses.KHI!;
    const g = await row('FG-GUM-001', K);
    const half = String(Math.floor(g.available / 2) + 1);
    const res = await Promise.allSettled([1, 2].map((i) => sys((tx) => ops.reserve(tx, ctx, { itemId: ids.items['FG-GUM-001']!, warehouseId: K, qty: q(half), refType: 'test_order', refId: ids.items['FG-GUM-001']!, key: `race-${i}` }))));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await row('FG-GUM-001', K)).available).toBe(g.available - Number(half));
  });

  it('approves a count only with reasons and blocks movements from being edited', async () => {
    const K = ids.warehouses.KHI!;
    const c = await sys((tx) => ops.startCount(tx, ctx, K, [ids.items['PK-LBL-001']!]));
    const [l] = await sys((tx) => tx`select id from supply.stock_count_lines where count_id = ${c}`);
    await sys((tx) => ops.enterCount(tx, ctx, c, [{ lineId: l!.id, counted: '440' }]));
    await expect(sys((tx) => ops.approveCount(tx, ctx, c))).rejects.toThrow(/reason/);
    await sys((tx) => ops.enterCount(tx, ctx, c, [{ lineId: l!.id, counted: '440', reason: 'count_variance' }]));
    await sys((tx) => ops.approveCount(tx, ctx, c));
    expect((await row('PK-LBL-001', K)).available).toBe(440);
    await expect(db()`update supply.movements set quantity = 1 where brand_id = ${T.brandId}`).rejects.toThrow(/immutable/);
  });

  it('plans replenishment: coverage, stockout date and recommendations', async () => {
    const plan = await sys((tx) => replenishmentPlan(tx, T.brandId, TODAY));
    const shj = plan.find((p) => p.item.sku === 'FG-SHJ-030')!;
    expect(shj.daily).toBeGreaterThan(5);
    expect(shj.sufficiency).toBe('good');
    expect(shj.coverDays).toBeCloseTo(shj.item.available / shj.daily, 5);
    const raw = plan.find((p) => p.item.sku === 'RM-SHI-001')!;
    expect(raw.demandSource).toBe('dependent'); // driven by finished Shilajit through the BOM
    expect(raw.daily).toBeCloseTo(shj.daily * 40, 3);
    const mor = plan.find((p) => p.item.sku === 'FG-MOR-100')!;
    expect(mor.daily).toBeGreaterThan(0);
    const d = await sys((tx) => dashboard(tx, T.brandId, TODAY));
    expect(d.valueTotal).toBeGreaterThan(0);
    expect(d.qcPending).toBeGreaterThan(0);
    const delayed = await sys((tx) => replenishmentPlan(tx, T.brandId, TODAY, { demandFactor: 2 }));
    expect(delayed.find((p) => p.item.sku === 'FG-SHJ-030')!.daily).toBeCloseTo(shj.daily * 2, 5);
  });
});

describe('security', () => {
  it('isolates brands under RLS and blocks direct writes', async () => {
    const other = await makeTenant('Other Brand');
    const seen = await asUser(other.userId, (tx) => tx`select count(*)::int n from supply.items where brand_id = ${T.brandId}`);
    expect(seen[0]!.n).toBe(0);
    const mine = await asUser(T.userId, (tx) => tx`select count(*)::int n from supply.items where brand_id = ${T.brandId}`);
    expect(mine[0]!.n).toBeGreaterThan(10);
    await expect(asUser(T.userId, (tx) => tx`insert into supply.counters (brand_id, key) values (${T.brandId}, 'x')`)).rejects.toThrow();
    await expect(supplyAction(other.userId, T.brandId, 'operate', async () => 1)).rejects.toThrow(/permission/);
    const viewer = await addMember(T.orgId, 'viewer');
    expect(await supplyAction(viewer, T.brandId, 'read', async () => 1)).toBe(1);
    await expect(supplyAction(viewer, T.brandId, 'operate', async () => 1)).rejects.toThrow(/permission/);
  });

  it('resets only a demo workspace', async () => {
    const other = await makeTenant('Real Brand');
    await expect(sys((tx) => resetDemo(tx, { brandId: other.brandId, userId: other.userId, today: TODAY }))).rejects.toThrow(/demo workspace/);
    await sys((tx) => resetDemo(tx, ctx));
    expect(await mismatches()).toHaveLength(0);
    expect((await row('FG-SHJ-030', (await sys((tx) => tx`select id from supply.warehouses where brand_id = ${T.brandId} and code = 'KHI'`))[0]!.id)).available).toBe(130);
  });
});

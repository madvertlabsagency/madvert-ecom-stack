/**
 * Demo workspace for Earthly Elementals. Everything here is FICTIONAL sample data except the existence of the
 * supplier relationship with Jahangeer Bhai (raw Shilajit and raw Moringa); his prices, quantities and lead times
 * are samples too. The demo lives in its own brand flagged is_demo, is never connected to Shopify, and can be reset.
 * All records are created through the same service functions staff use, so they are internally consistent.
 */
import type { Tx } from '@/core/db';
import { q } from './qty';
import { addDays } from './planning';
import { addLocation, createItem, createSupplier, createWarehouse, initializeSupply, upsertSupplierItem } from './catalog';
import { createPurchaseOrder, approvePurchaseOrder, advancePurchaseOrder, recordDispatch, receiveShipment, submitPurchaseOrder } from './procurement';
import { addStock, approveCount, approveTransfer, createTransfer, dispatchTransfer, enterCount, receiveTransfer, reportDamage, reserve, startCount } from './operations';
import { createBom, createProductionOrder, approveProduction } from './production';
import type { Ctx } from './access';

export const DEMO_NOTICE = 'Demo workspace: every quantity, price, date and supplier detail is fictional sample data. Nothing here reaches Shopify or your real books.';

const SUPPLIERS = [
  { name: 'Jahangeer Bhai', vendorType: 'raw_material', city: 'Chitral', notes: 'Real supplier relationship (raw Shilajit and raw Moringa). Contact details, prices and lead times shown are SAMPLE values: replace them.', terms: 0, advance: '50' },
  { name: 'Bottle Supplier — Demo', vendorType: 'packaging', city: 'Karachi', terms: 15 },
  { name: 'Spoon Supplier — Demo', vendorType: 'packaging', city: 'Lahore', terms: 15 },
  { name: 'Printing Vendor — Demo', vendorType: 'packaging', city: 'Karachi', terms: 7 },
  { name: 'Box Manufacturer — Demo', vendorType: 'packaging', city: 'Karachi', terms: 15, advance: '30' },
  { name: 'Gummies Manufacturer — Demo', vendorType: 'finished_goods', city: 'Lahore', terms: 30, advance: '40' },
  { name: 'Pouch Supplier — Demo', vendorType: 'packaging', city: 'Karachi', terms: 15 },
  { name: 'Packaging Vendor — Demo', vendorType: 'packaging', city: 'Karachi', terms: 7 },
  { name: 'Transport Partner — Demo', vendorType: 'transport', city: 'Peshawar', terms: 0 },
] as const;

// sku, name, kind, base unit, price (PKR) per unit, price unit, supplier, lead (prod, transport), moq, qc, expiry
const ITEMS: [string, string, string, 'g' | 'pc', string, string, string | null, [number, number], string | null, boolean, boolean][] = [
  ['RM-SHI-001', 'Raw Shilajit', 'raw_material', 'g', '12000', 'kg', 'Jahangeer Bhai', [7, 3], '5000', true, false],
  ['RM-MOR-001', 'Raw Moringa', 'raw_material', 'g', '1500', 'kg', 'Jahangeer Bhai', [5, 3], '10000', true, false],
  ['PK-JAR-001', 'Shilajit glass jar', 'packaging', 'pc', '90', 'pc', 'Bottle Supplier — Demo', [10, 2], '500', false, false],
  ['PK-SPN-001', 'Shilajit spoon', 'packaging', 'pc', '20', 'pc', 'Spoon Supplier — Demo', [7, 3], '1000', false, false],
  ['PK-STK-001', 'Shilajit sticker', 'packaging', 'pc', '15', 'pc', 'Printing Vendor — Demo', [5, 1], '1000', false, false],
  ['PK-BOX-001', 'Shilajit branded box', 'packaging', 'pc', '65', 'pc', 'Box Manufacturer — Demo', [14, 1], '500', false, false],
  ['PK-PCH-001', 'Moringa pouch', 'packaging', 'pc', '40', 'pc', 'Pouch Supplier — Demo', [10, 1], '500', true, false],
  ['PK-LBL-001', 'Moringa label', 'packaging', 'pc', '12', 'pc', 'Printing Vendor — Demo', [5, 1], '1000', false, false],
  ['PK-SEL-001', 'Protective seal', 'packaging', 'pc', '5', 'pc', 'Packaging Vendor — Demo', [3, 1], '1000', false, false],
  ['PK-CTN-001', 'Shipping carton', 'consumable', 'pc', '35', 'pc', 'Packaging Vendor — Demo', [3, 1], '200', false, false],
  ['FG-GUM-001', 'Shilajit Gummies (illustrative one-bottle SKU)', 'finished_good', 'pc', '450', 'pc', 'Gummies Manufacturer — Demo', [21, 2], '500', true, true],
  ['FG-SHJ-030', 'Shilajit Resin (illustrative 30 g jar)', 'finished_good', 'pc', '675', 'pc', null, [0, 0], null, true, true],
  ['FG-MOR-100', 'Moringa Powder (illustrative 100 g pouch)', 'finished_good', 'pc', '245', 'pc', null, [0, 0], null, true, true],
  ['BN-SHJ-GUM', 'Shilajit Resin and Gummies Bundle', 'bundle', 'pc', '1125', 'pc', null, [0, 0], null, false, false],
  ['FG-FUTURE-01', 'Future wellness product (placeholder)', 'finished_good', 'pc', '0', 'pc', null, [0, 0], null, true, true],
];

/** Small deterministic generator so the demo history is the same on every reset. */
function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }

export async function seedDemo(tx: Tx, ctx: Ctx) {
  const T = ctx.today;
  await initializeSupply(tx, ctx.brandId, { isDemo: true });
  await tx`update supply.settings set is_demo = true, po_approval_threshold_minor = 0 where brand_id = ${ctx.brandId}`;
  const W: Record<string, string> = {};
  W.KHI = await createWarehouse(tx, ctx, { code: 'KHI', name: 'Karachi warehouse', city: 'Karachi', country: 'PK', kind: 'processing', storageRequirements: 'Cool, dry, away from sunlight (sample)' });
  W.CHT = await createWarehouse(tx, ctx, { code: 'CHT', name: 'Chitral collection point', city: 'Chitral', country: 'PK', kind: 'collection_point' });
  W.UAE = await createWarehouse(tx, ctx, { code: 'UAE-DXB', name: 'UAE distribution (planned)', city: 'Dubai', country: 'AE', kind: 'distribution', status: 'planned', capacityNote: 'Planned location. No inventory, fulfilment disabled.' });
  await tx`update supply.warehouses set fulfillment_enabled = true, fulfillment_markets = '{PK}' where id = ${W.KHI}`;
  for (const [code, name, purpose] of [['RM', 'Raw material storage', 'raw_material'], ['PRC', 'Processing and manufacturing', 'processing'], ['PKG', 'Packaging storage', 'packaging'], ['FG', 'Finished goods storage', 'finished_goods'], ['QH', 'Quality-hold area', 'quality_hold'], ['DMG', 'Damaged and returned stock', 'damaged_returns'], ['FUL', 'Fulfilment area', 'fulfillment']] as const)
    await addLocation(tx, ctx, W.KHI, { code, name, purpose });
  for (const [code, name, purpose] of [['RM', 'Raw material storage', 'raw_material'], ['COL', 'Supplier collection point', 'collection'], ['IN', 'Batch intake', 'intake'], ['CON', 'Consolidation before transport', 'consolidation']] as const)
    await addLocation(tx, ctx, W.CHT, { code, name, purpose });
  for (const [code, name, purpose] of [['DST', 'Future distribution warehouse', 'finished_goods'], ['FUL', 'Local fulfilment', 'fulfillment']] as const)
    await addLocation(tx, ctx, W.UAE, { code, name, purpose });

  const S: Record<string, string> = {};
  for (const s of SUPPLIERS) S[s.name] = await createSupplier(tx, ctx, { name: s.name, city: s.city, vendorType: s.vendorType as never, paymentTermsDays: s.terms, advancePct: 'advance' in s ? s.advance : null,
    notes: 'notes' in s ? s.notes : 'Fictional demo supplier.', isSampleProfile: true });

  const I: Record<string, string> = {};
  for (const [sku, name, kind, base, price, unit, sup, [pl, tl], moq, qc, exp] of ITEMS) {
    I[sku] = await createItem(tx, ctx, { sku, name, kind: kind as never, baseUnit: base, requiresQc: qc, trackExpiry: exp, shelfLifeDays: exp ? 730 : null, standardCost: price, standardCostUnit: unit, specStatus: 'sample',
      description: 'Sample record: replace with actual specifications.' });
    if (sup) await upsertSupplierItem(tx, ctx, { supplierId: S[sup]!, itemId: I[sku]!, price, priceUnit: unit, moq, moqUnit: base, productionLeadDays: pl, transportLeadDays: tl, isPreferred: true });
  }
  await tx`update supply.items set is_active = false where id = ${I['FG-FUTURE-01']!}`;
  await tx`insert into supply.item_units (item_id, brand_id, code, name, to_base) values (${I['PK-CTN-001']!}, ${ctx.brandId}, 'bundle', 'Bundle of 50', 50), (${I['PK-SPN-001']!}, ${ctx.brandId}, 'carton', 'Carton of 250', 250)`;

  // Bills of materials (sample yields: must be validated by qualified staff before real production).
  await createBom(tx, ctx, { itemId: I['FG-SHJ-030']!, specStatus: 'sample', notes: 'Illustrative: 30 g processed resin per jar at an assumed 75 % raw-to-resin yield (40 g raw). Not a validated formulation.', components: [
    { itemId: I['RM-SHI-001']!, qty: '30', unit: 'g', yieldPct: '75' }, { itemId: I['PK-JAR-001']!, qty: '1', unit: 'pc' }, { itemId: I['PK-SPN-001']!, qty: '1', unit: 'pc' },
    { itemId: I['PK-STK-001']!, qty: '1', unit: 'pc' }, { itemId: I['PK-BOX-001']!, qty: '1', unit: 'pc' }, { itemId: I['PK-SEL-001']!, qty: '1', unit: 'pc' }] });
  await createBom(tx, ctx, { itemId: I['FG-MOR-100']!, specStatus: 'sample', notes: 'Illustrative: 100 g processed powder per pouch at an assumed 80 % yield (125 g raw).', components: [
    { itemId: I['RM-MOR-001']!, qty: '100', unit: 'g', yieldPct: '80' }, { itemId: I['PK-PCH-001']!, qty: '1', unit: 'pc' }, { itemId: I['PK-LBL-001']!, qty: '1', unit: 'pc' }, { itemId: I['PK-SEL-001']!, qty: '1', unit: 'pc' }] });
  await createBom(tx, ctx, { itemId: I['BN-SHJ-GUM']!, kind: 'kit', specStatus: 'sample', components: [{ itemId: I['FG-SHJ-030']!, qty: '1', unit: 'pc' }, { itemId: I['FG-GUM-001']!, qty: '1', unit: 'pc' }] });

  // Opening stock. Some openings are lower than the target figures because demo receipts below add the rest.
  const exp = addDays(T, 540);
  const open = async (sku: string, wh: string, qty: string, unit: string, extra: Record<string, unknown> = {}) =>
    addStock(tx, ctx, { itemId: I[sku]!, warehouseId: W[wh]!, qty, unit, reason: 'opening', note: 'Demo opening balance', ...extra });
  await open('RM-SHI-001', 'KHI', '12', 'kg', { supplierLot: 'JB-SHI-0925' });
  await open('RM-MOR-001', 'KHI', '15', 'kg', { supplierLot: 'JB-MOR-0925' });
  await open('PK-JAR-001', 'KHI', '520', 'pc');
  await open('PK-SPN-001', 'KHI', '450', 'pc');
  await open('PK-STK-001', 'KHI', '200', 'pc');
  await open('PK-BOX-001', 'KHI', '350', 'pc');
  await open('PK-SEL-001', 'KHI', '1003', 'pc');
  await open('PK-PCH-001', 'KHI', '400', 'pc');
  await open('PK-LBL-001', 'KHI', '450', 'pc');
  await open('PK-CTN-001', 'KHI', '300', 'pc');
  await open('FG-SHJ-030', 'KHI', '150', 'pc', { expiryDate: exp, mfgDate: addDays(T, -30) });
  await open('FG-GUM-001', 'KHI', '100', 'pc', { expiryDate: addDays(T, 75), supplierLot: 'GM-2411', mfgDate: addDays(T, -290) });
  await open('FG-MOR-100', 'KHI', '80', 'pc', { expiryDate: addDays(T, 300), mfgDate: addDays(T, -60) });
  await open('RM-SHI-001', 'CHT', '25', 'kg', { supplierLot: 'JB-SHI-1025' });
  await open('RM-MOR-001', 'CHT', '45', 'kg', { supplierLot: 'JB-MOR-1025' });
  await open('FG-SHJ-030', 'CHT', '200', 'pc', { expiryDate: addDays(T, 600), mfgDate: addDays(T, -5) });

  // 20 finished Shilajit reserved for open customer orders -> 130 available to sell.
  await reserve(tx, ctx, { itemId: I['FG-SHJ-030']!, warehouseId: W.KHI!, qty: q('20'), refType: 'demo_customer_orders', refId: W.KHI!, key: 'demo:reserve' });

  // Completed transfer: 5 kg Moringa Chitral -> Karachi (Karachi 15 + 5 = 20 kg, Chitral 45 - 5 = 40 kg).
  const t1 = await createTransfer(tx, ctx, { fromWarehouseId: W.CHT!, toWarehouseId: W.KHI!, carrier: 'Transport Partner — Demo', expectedArrival: addDays(T, -10), lines: [{ itemId: I['RM-MOR-001']!, qty: '5', unit: 'kg' }] });
  await approveTransfer(tx, ctx, t1); await dispatchTransfer(tx, ctx, t1, addDays(T, -12));
  const [tl] = await tx`select id from supply.transfer_lines where transfer_id = ${t1}`;
  await receiveTransfer(tx, ctx, { transferId: t1, receivedOn: addDays(T, -10), lines: [{ lineId: tl!.id, received: '5000' }] });
  // Finished Shilajit 200 units in transit Chitral -> Karachi (the separate incoming shipment).
  const t2 = await createTransfer(tx, ctx, { fromWarehouseId: W.CHT!, toWarehouseId: W.KHI!, carrier: 'Transport Partner — Demo', trackingNumber: 'DEMO-TP-1182', expectedArrival: addDays(T, 3), transportMinor: 150000,
    lines: [{ itemId: I['FG-SHJ-030']!, qty: '200', unit: 'pc' }] });
  await approveTransfer(tx, ctx, t2); await dispatchTransfer(tx, ctx, t2, addDays(T, -1));
  // The confirmed but not started replenishment: 300 finished Shilajit (production order, approved, materials not reserved yet).
  const mo = await createProductionOrder(tx, ctx, { itemId: I['FG-SHJ-030']!, warehouseId: W.KHI!, qty: '300', plannedStart: addDays(T, 6), plannedEnd: addDays(T, 12), notes: 'Demo: confirmed replenishment batch.' });
  await approveProduction(tx, ctx, mo);

  // Purchase orders.
  const po = async (sup: string, lines: { sku: string; qty: string; unit: string; price: string }[], o: Record<string, unknown> = {}) => {
    const id = await createPurchaseOrder(tx, ctx, { supplierId: S[sup]!, warehouseId: W.KHI!, orderDate: addDays(T, -14), expectedDispatch: addDays(T, -2), expectedDelivery: addDays(T, 4),
      lines: lines.map((l) => ({ itemId: I[l.sku]!, qty: l.qty, unit: l.unit, price: l.price })), notes: 'Demo purchase order', ...o });
    await submitPurchaseOrder(tx, ctx, id); await approvePurchaseOrder(tx, ctx, id);
    return id;
  };
  const lineOf = async (poId: string) => tx`select id, item_id from supply.purchase_order_lines where purchase_order_id = ${poId} order by line_no`;
  // Raw material in transit from Chitral: 10 kg Shilajit + 15 kg Moringa, transport PKR 2,500.
  const raw = await po('Jahangeer Bhai', [{ sku: 'RM-SHI-001', qty: '10', unit: 'kg', price: '12000' }, { sku: 'RM-MOR-001', qty: '15', unit: 'kg', price: '1500' }], { transportMinor: 250000, expectedDelivery: addDays(T, 4), advanceMinor: 6000000 });
  await advancePurchaseOrder(tx, ctx, raw, 'sent'); await advancePurchaseOrder(tx, ctx, raw, 'confirmed');
  const rl = await lineOf(raw);
  await recordDispatch(tx, ctx, { purchaseOrderId: raw, dispatchedOn: addDays(T, -1), expectedArrival: addDays(T, 4), origin: 'Chitral', carrier: 'Transport Partner — Demo', transportMinor: 250000,
    lines: rl.map((l, i) => ({ poLineId: l.id, qty: i === 0 ? '10' : '15', unit: 'kg' })) });
  // 1,000 spoons ordered (sent, awaiting confirmation).
  const sp = await po('Spoon Supplier — Demo', [{ sku: 'PK-SPN-001', qty: '1000', unit: 'pc', price: '20' }], { expectedDispatch: addDays(T, 5), expectedDelivery: addDays(T, 9) });
  await advancePurchaseOrder(tx, ctx, sp, 'sent');
  // 500 jars confirmed, awaiting dispatch.
  const jar = await po('Bottle Supplier — Demo', [{ sku: 'PK-JAR-001', qty: '500', unit: 'pc', price: '90' }], { expectedDispatch: addDays(T, 2), expectedDelivery: addDays(T, 5) });
  await advancePurchaseOrder(tx, ctx, jar, 'sent'); await advancePurchaseOrder(tx, ctx, jar, 'confirmed');
  // 1,000 stickers: all dispatched, 400 received (stock 200 + 400 = 600), 600 still in transit.
  const stk = await po('Printing Vendor — Demo', [{ sku: 'PK-STK-001', qty: '1000', unit: 'pc', price: '15' }], { orderDate: addDays(T, -20), expectedDelivery: addDays(T, -3) });
  await advancePurchaseOrder(tx, ctx, stk, 'sent'); await advancePurchaseOrder(tx, ctx, stk, 'confirmed');
  const [stl] = await lineOf(stk);
  const stkShip = await recordDispatch(tx, ctx, { purchaseOrderId: stk, dispatchedOn: addDays(T, -6), expectedArrival: addDays(T, -3), lines: [{ poLineId: stl!.id, qty: '1000' }] });
  const [stkSl] = await tx`select id from supply.shipment_lines where shipment_id = ${stkShip}`;
  await receiveShipment(tx, ctx, { shipmentId: stkShip, receivedOn: addDays(T, -3), notes: 'Partial delivery: 600 still with the courier', lines: [{ shipmentLineId: stkSl!.id, received: '400' }] });
  // 500 boxes under production at the manufacturer.
  const box = await po('Box Manufacturer — Demo', [{ sku: 'PK-BOX-001', qty: '500', unit: 'pc', price: '65' }], { expectedDispatch: addDays(T, 8), expectedDelivery: addDays(T, 10) });
  await advancePurchaseOrder(tx, ctx, box, 'sent'); await advancePurchaseOrder(tx, ctx, box, 'confirmed'); await advancePurchaseOrder(tx, ctx, box, 'in_production');
  // 500 gummies awaiting manufacturer confirmation.
  const gum = await po('Gummies Manufacturer — Demo', [{ sku: 'FG-GUM-001', qty: '500', unit: 'pc', price: '450' }], { expectedDispatch: addDays(T, 18), expectedDelivery: addDays(T, 21) });
  await advancePurchaseOrder(tx, ctx, gum, 'sent');
  // 500 Moringa pouches delivered, awaiting inspection (quality hold, not available).
  const pch = await po('Pouch Supplier — Demo', [{ sku: 'PK-PCH-001', qty: '500', unit: 'pc', price: '40' }], { orderDate: addDays(T, -12), expectedDelivery: addDays(T, -1) });
  await advancePurchaseOrder(tx, ctx, pch, 'sent'); await advancePurchaseOrder(tx, ctx, pch, 'confirmed');
  const [pcl] = await lineOf(pch);
  const pchShip = await recordDispatch(tx, ctx, { purchaseOrderId: pch, dispatchedOn: addDays(T, -3), expectedArrival: addDays(T, -1), lines: [{ poLineId: pcl!.id, qty: '500' }] });
  const [pchSl] = await tx`select id from supply.shipment_lines where shipment_id = ${pchShip}`;
  await receiveShipment(tx, ctx, { shipmentId: pchShip, receivedOn: addDays(T, -1), lines: [{ shipmentLineId: pchSl!.id, received: '500', supplierLot: 'PS-1124' }] });

  // 20 jars broken (reported, awaiting approval) -> 500 available.
  await reportDamage(tx, ctx, { itemId: I['PK-JAR-001']!, warehouseId: W.KHI!, qty: '20', unit: 'pc', reason: 'broken', department: 'Warehouse', description: 'Demo: carton dropped during unloading' });
  // Seal count: 1,003 on record, 1,000 counted.
  const cnt = await startCount(tx, ctx, W.KHI!, [I['PK-SEL-001']!]);
  const [cl] = await tx`select id from supply.stock_count_lines where count_id = ${cnt}`;
  await enterCount(tx, ctx, cnt, [{ lineId: cl!.id, counted: '1000', reason: 'count_variance' }]);
  await approveCount(tx, ctx, cnt);

  // 120 days of fictional daily sales (deterministic), with a 5-day Moringa stockout that the forecast ignores.
  const r = rng(42);
  const rows: { item: string; day: string; qty: number; stockout: boolean }[] = [];
  for (let i = 120; i >= 1; i--) {
    const day = addDays(T, -i); const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); const wk = dow === 5 || dow === 6 ? 1.25 : 1; const growth = 1 + (120 - i) / 400;
    const n = (base: number) => Math.max(0, Math.round(base * wk * growth * (0.6 + r() * 0.8)));
    rows.push({ item: 'FG-SHJ-030', day, qty: n(9), stockout: false });
    rows.push({ item: 'FG-GUM-001', day, qty: n(4), stockout: false });
    const out = i >= 40 && i <= 44;
    rows.push({ item: 'FG-MOR-100', day, qty: out ? 0 : n(3), stockout: out });
    rows.push({ item: 'BN-SHJ-GUM', day, qty: n(1), stockout: false });
  }
  for (const x of rows) await tx`insert into supply.demand_daily (brand_id, item_id, day, source, quantity, stockout) values (${ctx.brandId}, ${I[x.item]!}, ${x.day}, 'demo', ${x.qty}, ${x.stockout})`;
  return { warehouses: W, suppliers: S, items: I };
}

/** Deletes every Supply record of a demo brand (refuses for a non-demo brand) and seeds again. */
export async function resetDemo(tx: Tx, ctx: Ctx) {
  const [st] = await tx`select is_demo from supply.settings where brand_id = ${ctx.brandId}`;
  const [b] = await tx`select is_demo from core.brands where id = ${ctx.brandId}`;
  if (!st?.is_demo || !b?.is_demo) throw new Error('Reset is only available in a demo workspace');
  await tx`select set_config('supply.allow_reset', 'on', true)`;
  for (const t of ['alerts', 'finance_requests', 'forecast_overrides', 'demand_daily', 'policies', 'production_materials', 'lot_links', 'stock_count_lines', 'stock_counts', 'damage_records',
    'inspections', 'grn_lines', 'grns', 'transfer_lines', 'transfers', 'shipment_lines', 'shipments', 'purchase_order_lines', 'balances', 'movements', 'operations', 'production_orders', 'bom_components', 'boms',
    'purchase_orders', 'quotations', 'rfqs', 'lots', 'supplier_prices', 'supplier_items', 'item_units', 'items', 'suppliers', 'locations', 'warehouses', 'counters'])
    await tx.unsafe(`delete from supply.${t} where brand_id = $1`, [ctx.brandId]);
  await tx`select set_config('supply.allow_reset', 'off', true)`;
  return seedDemo(tx, ctx);
}

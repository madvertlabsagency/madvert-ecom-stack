/**
 * Production orders: draft -> approved -> materials reserved -> in progress -> quality control -> released.
 * Materials move available -> reserved -> wip -> consumed; leftovers return to available. Output goes to quality hold
 * as a new lot whose cost is the actual material cost plus labour, processing and overhead, divided by good output.
 * The same gram is never both raw material and finished goods: it leaves wip when the output is recorded.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { q, s, costOf, div, type Q } from './qty';
import { capacity, requirements, type Bom } from './bom';
import { itemOf, log, move, newLot, nextNo, openOp, pickFefo, shift, warehouseOf } from './stock';
import { requestFinance } from './finance';
import type { Ctx } from './access';

const uuid = z.string().uuid();
const decimal = z.string().trim().regex(/^\d+(\.\d{1,6})?$/, 'Enter a number');
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const BomSchema = z.object({
  itemId: uuid, kind: z.enum(['manufacture', 'kit']).default('manufacture'), outputQty: decimal.default('1'), laborMinutes: decimal.optional().nullable(),
  specStatus: z.enum(['unverified', 'sample', 'validated']).default('unverified'), notes: optText(2000), activate: z.boolean().default(true),
  components: z.array(z.object({ itemId: uuid, qty: decimal, unit: z.string().min(1), yieldPct: decimal.default('100'), notes: optText(300) })).min(1).max(40),
});
export async function createBom(tx: Tx, ctx: Ctx, input: z.input<typeof BomSchema>) {
  const d = BomSchema.parse(input);
  const out = await itemOf(tx, ctx.brandId, d.itemId);
  if (!['finished_good', 'bundle', 'ingredient'].includes(out.kind)) throw new Error('A BOM produces a finished good, bundle or processed ingredient');
  const [v] = await tx`select coalesce(max(version), 0) + 1 as v from supply.boms where item_id = ${d.itemId}`;
  if (d.activate) await tx`update supply.boms set status = 'archived' where item_id = ${d.itemId} and status = 'active'`;
  const [b] = await tx`insert into supply.boms (brand_id, item_id, version, kind, status, output_qty, labor_minutes, spec_status, notes, validated_by, validated_at)
    values (${ctx.brandId}, ${d.itemId}, ${v!.v}, ${d.kind}, ${d.activate ? 'active' : 'draft'}, ${d.outputQty}, ${d.laborMinutes ?? null}, ${d.specStatus}, ${d.notes},
            ${d.specStatus === 'validated' ? ctx.userId : null}, ${d.specStatus === 'validated' ? new Date() : null}) returning id`;
  const { toBase } = await import('./units');
  for (const c of d.components) {
    const it = await itemOf(tx, ctx.brandId, c.itemId);
    if (it.id === out.id) throw new Error('An item cannot be its own component');
    await tx`insert into supply.bom_components (brand_id, bom_id, item_id, qty_per_output, yield_pct, notes) values (${ctx.brandId}, ${b!.id}, ${it.id}, ${s(toBase(c.qty, c.unit, it.base_unit, it.packs))}, ${c.yieldPct}, ${c.notes})`;
  }
  await log(tx, ctx, 'bom.created', 'bom', b!.id, { sku: out.sku, version: v!.v, spec: d.specStatus });
  return b!.id as string;
}

export async function loadBom(tx: Tx, bomId: string): Promise<Bom & { id: string; itemId: string; kind: string; specStatus: string; version: number }> {
  const [b] = await tx`select id, item_id, kind, spec_status, version, output_qty::text from supply.boms where id = ${bomId}`;
  if (!b) throw new Error('Unknown BOM');
  const comps = await tx`select c.item_id, i.sku, i.name, i.base_unit, c.qty_per_output::text, c.yield_pct::text from supply.bom_components c join supply.items i on i.id = c.item_id where c.bom_id = ${bomId} order by i.kind, i.sku`;
  return { id: b.id, itemId: b.item_id, kind: b.kind, specStatus: b.spec_status, version: b.version, outputQty: b.output_qty,
    components: comps.map((c) => ({ itemId: c.item_id, sku: c.sku, name: c.name, baseUnit: c.base_unit, qtyPerOutput: c.qty_per_output, yieldPct: c.yield_pct })) };
}

export async function activeBom(tx: Tx, brandId: string, itemId: string) {
  const [b] = await tx`select id from supply.boms where brand_id = ${brandId} and item_id = ${itemId} and status = 'active'`;
  return b ? loadBom(tx, b.id) : null;
}

/** Available (unrestricted, QC-approved) stock per component at a warehouse. */
export async function availableAt(tx: Tx, brandId: string, warehouseId: string, itemIds: string[]) {
  const rows = itemIds.length ? await tx`select b.item_id, sum(b.quantity)::text as qty from supply.balances b join supply.lots l on l.id = b.lot_id
    where b.brand_id = ${brandId} and b.warehouse_id = ${warehouseId} and b.bucket = 'available' and b.item_id in ${tx(itemIds)}
      and l.qc_status not in ('rejected', 'recalled', 'quarantined') group by b.item_id` : [];
  return new Map(rows.map((r) => [r.item_id as string, q(r.qty)]));
}

export async function capacityAt(tx: Tx, brandId: string, warehouseId: string, bomId: string, target?: Q) {
  const bom = await loadBom(tx, bomId);
  return { bom, ...capacity(bom, await availableAt(tx, brandId, warehouseId, bom.components.map((c) => c.itemId)), target) };
}

export const ProductionSchema = z.object({
  itemId: uuid, warehouseId: uuid, qty: decimal, mode: z.enum(['in_house', 'outsourced', 'packaging_only', 'repackaging', 'assembly']).default('in_house'),
  plannedStart: date.optional().nullable(), plannedEnd: date.optional().nullable(), notes: optText(1000),
});
export async function createProductionOrder(tx: Tx, ctx: Ctx, input: z.input<typeof ProductionSchema>) {
  const d = ProductionSchema.parse(input);
  const it = await itemOf(tx, ctx.brandId, d.itemId);
  await warehouseOf(tx, ctx.brandId, d.warehouseId);
  const bom = await activeBom(tx, ctx.brandId, it.id);
  if (!bom) throw new Error(`${it.sku} has no active bill of materials`);
  if (bom.kind === 'kit') throw new Error('Bundles are not produced: they are exploded into their products when sold');
  const number = await nextNo(tx, ctx.brandId, 'MO');
  const [o] = await tx`insert into supply.production_orders (brand_id, number, item_id, bom_id, warehouse_id, mode, planned_qty, planned_start, planned_end, notes, created_by, responsible_user_id)
    values (${ctx.brandId}, ${number}, ${it.id}, ${bom.id}, ${d.warehouseId}, ${d.mode}, ${d.qty}, ${d.plannedStart ?? null}, ${d.plannedEnd ?? null}, ${d.notes}, ${ctx.userId}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'production.created', 'production_order', o!.id, { number, sku: it.sku, qty: d.qty });
  return o!.id as string;
}

async function orderOf(tx: Tx, ctx: Ctx, id: string) {
  const [o] = await tx`select * from supply.production_orders where id = ${id} and brand_id = ${ctx.brandId} for update`;
  if (!o) throw new Error('Unknown production order');
  return o;
}

/**
 * Approval needs a BOM whose specification is validated by qualified staff. A demo workspace may use sample BOMs
 * so the workflow can be tried; production brands cannot.
 */
export async function approveProduction(tx: Tx, ctx: Ctx, id: string) {
  const o = await orderOf(tx, ctx, id);
  if (o.status !== 'draft') throw new Error('Only a draft can be approved');
  const bom = await loadBom(tx, o.bom_id);
  const [st] = await tx`select is_demo from supply.settings where brand_id = ${ctx.brandId}`;
  if (bom.specStatus !== 'validated' && !(st?.is_demo && bom.specStatus === 'sample'))
    throw new Error('This BOM is not validated. Quantities, yields and processing must be confirmed by qualified staff before production.');
  await tx`update supply.production_orders set status = 'approved', approved_by = ${ctx.userId} where id = ${id}`;
  await log(tx, ctx, 'production.approved', 'production_order', id, { number: o.number });
}

/** Reserves every component FEFO. Fails as a whole (nothing reserved) when any component is short, listing all shortages. */
export async function reserveMaterials(tx: Tx, ctx: Ctx, id: string) {
  const o = await orderOf(tx, ctx, id);
  if (o.status !== 'approved') throw new Error('Approve the order first');
  const cap = await capacityAt(tx, ctx.brandId, o.warehouse_id, o.bom_id, q(o.planned_qty));
  const short = cap.rows.filter((r) => (r.shortage ?? 0n) > 0n);
  if (short.length) throw new Error(`Not enough materials: ${short.map((r) => `${r.sku} short ${s(r.shortage!)} ${r.baseUnit}`).join('; ')}. You can make ${s(cap.maxUnits)} now (limited by ${cap.limiting.join(', ')}).`);
  const op = await openOp(tx, ctx, 'production.reserve', { type: 'production_order', id });
  for (const r of requirements(cap.bom, q(o.planned_qty))) {
    const picks = await pickFefo(tx, ctx.brandId, r.itemId, o.warehouse_id, 'available', r.required);
    for (const p of picks) {
      await shift(tx, ctx, op, { itemId: r.itemId, lotId: p.lotId, from: { warehouseId: o.warehouse_id, bucket: 'available' }, to: { warehouseId: o.warehouse_id, bucket: 'reserved' }, qty: p.qty, type: 'reserve', refType: 'production_order', refId: id });
      await tx`insert into supply.production_materials (brand_id, production_order_id, item_id, lot_id, qty_planned, qty_reserved) values (${ctx.brandId}, ${id}, ${r.itemId}, ${p.lotId}, ${s(p.qty)}, ${s(p.qty)})`;
    }
  }
  await tx`update supply.production_orders set status = 'materials_reserved' where id = ${id}`;
  await log(tx, ctx, 'production.reserved', 'production_order', id, { number: o.number });
}

/** Issues reserved materials to work in progress. */
export async function startProduction(tx: Tx, ctx: Ctx, id: string) {
  const o = await orderOf(tx, ctx, id);
  if (o.status !== 'materials_reserved') throw new Error('Reserve the materials first');
  const op = await openOp(tx, ctx, 'production.issue', { type: 'production_order', id });
  for (const m of await tx`select * from supply.production_materials where production_order_id = ${id}`) {
    await shift(tx, ctx, op, { itemId: m.item_id, lotId: m.lot_id, from: { warehouseId: o.warehouse_id, bucket: 'reserved' }, to: { warehouseId: o.warehouse_id, bucket: 'wip' }, qty: q(m.qty_reserved), type: 'issue', refType: 'production_order', refId: id });
    await tx`update supply.production_materials set qty_issued = qty_reserved where id = ${m.id}`;
  }
  await tx`update supply.production_orders set status = 'in_progress', started_at = now() where id = ${id}`;
  await log(tx, ctx, 'production.started', 'production_order', id, { number: o.number });
}

export const CompleteSchema = z.object({
  productionOrderId: uuid, goodQty: decimal, rejectedQty: decimal.default('0'), laborMinor: z.number().int().nonnegative().default(0), processingMinor: z.number().int().nonnegative().default(0),
  overheadMinor: z.number().int().nonnegative().default(0), lotCode: optText(80), mfgDate: date.optional().nullable(), expiryDate: date.optional().nullable(),
  // actual consumption per component item (base units); missing = planned. Leftover issued material returns to available.
  consumed: z.record(z.string().uuid(), decimal).default({}),
});
export async function completeProduction(tx: Tx, ctx: Ctx, input: z.input<typeof CompleteSchema>) {
  const d = CompleteSchema.parse(input);
  const o = await orderOf(tx, ctx, d.productionOrderId);
  if (o.status !== 'in_progress') throw new Error('Start the order first');
  const it = await itemOf(tx, ctx.brandId, o.item_id);
  const good = q(d.goodQty);
  if (good <= 0n) throw new Error('Enter the good output');
  if (it.track_expiry && !d.expiryDate) throw new Error('Enter the expiry date for this batch');
  const op = await openOp(tx, ctx, 'production.complete', { type: 'production_order', id: o.id });
  const mats = await tx`select pm.*, l.unit_cost_minor::text as cost from supply.production_materials pm join supply.lots l on l.id = pm.lot_id where pm.production_order_id = ${o.id} order by l.expiry_date nulls last, l.created_at`;
  // Spread each item's actual consumption over its issued lots in FEFO order.
  const left = new Map<string, Q>();
  for (const m of mats) if (!left.has(m.item_id)) left.set(m.item_id, d.consumed[m.item_id] !== undefined ? q(d.consumed[m.item_id]!) : mats.filter((x) => x.item_id === m.item_id).reduce((a, x) => a + q(x.qty_issued), 0n));
  for (const [itemId, want] of left) {
    const issued = mats.filter((x) => x.item_id === itemId).reduce((a, x) => a + q(x.qty_issued), 0n);
    if (want > issued) throw new Error('Consumption is more than was issued. Issue more material through a separate order or record it as a correction.');
  }
  let materialCost = 0; let costKnown = true;
  const lotId = await newLot(tx, ctx, { itemId: it.id, source: 'production', sourceId: o.id, code: d.lotCode, mfgDate: d.mfgDate ?? ctx.today, expiryDate: d.expiryDate ?? null, qcStatus: 'awaiting' });
  for (const m of mats) {
    const remaining = left.get(m.item_id)!;
    const issued = q(m.qty_issued);
    const use = remaining < issued ? remaining : issued;
    left.set(m.item_id, remaining - use);
    const back = issued - use;
    const ref = { refType: 'production_order', refId: o.id };
    if (use > 0n) {
      await move(tx, ctx, op, { itemId: m.item_id, lotId: m.lot_id, warehouseId: o.warehouse_id, bucket: 'wip', qty: -use, type: 'consume', ...ref });
      await tx`insert into supply.lot_links (brand_id, parent_lot_id, child_lot_id, production_order_id, quantity) values (${ctx.brandId}, ${m.lot_id}, ${lotId}, ${o.id}, ${s(use)})`;
      const c = costOf(use, m.cost); if (c === null) costKnown = false; else materialCost += c;
    }
    if (back > 0n) await shift(tx, ctx, op, { itemId: m.item_id, lotId: m.lot_id, from: { warehouseId: o.warehouse_id, bucket: 'wip' }, to: { warehouseId: o.warehouse_id, bucket: 'available' }, qty: back, type: 'return_from_wip', ...ref });
    await tx`update supply.production_materials set qty_consumed = ${s(use)}, qty_returned = ${s(back)} where id = ${m.id}`;
  }
  const total = materialCost + d.laborMinor + d.processingMinor + d.overheadMinor;
  const exact = costKnown ? div(q(total), good) : null; // minor per base unit
  await tx`update supply.lots set unit_cost_minor = ${exact === null ? null : s(exact)} where id = ${lotId}`;
  await move(tx, ctx, op, { itemId: it.id, lotId, warehouseId: o.warehouse_id, bucket: 'quality_hold', qty: good, type: 'produce', refType: 'production_order', refId: o.id });
  await tx`insert into supply.inspections (brand_id, number, lot_id, warehouse_id, source_type, source_id, qty_inspected) values (${ctx.brandId}, ${await nextNo(tx, ctx.brandId, 'QC')}, ${lotId}, ${o.warehouse_id}, 'production', ${o.id}, ${s(good)})`;
  await tx`update supply.production_orders set status = 'quality_control', completed_at = now(), output_lot_id = ${lotId}, actual_output_qty = ${s(good)}, rejected_qty = ${d.rejectedQty},
    labor_minor = ${d.laborMinor}, processing_minor = ${d.processingMinor}, overhead_minor = ${d.overheadMinor}, material_cost_minor = ${costKnown ? materialCost : null} where id = ${o.id}`;
  const [st] = await tx`select currency from supply.settings where brand_id = ${ctx.brandId}`;
  await requestFinance(tx, ctx, {
    kind: 'production_cost', key: `production:${o.id}`, amountMinor: total, currency: st?.currency ?? 'PKR', occurredOn: ctx.today, sourceType: 'production_order', sourceId: o.id,
    payload: { number: o.number, sku: it.sku, good_qty: s(good), rejected_qty: d.rejectedQty, material_minor: costKnown ? materialCost : null, labor_minor: d.laborMinor, processing_minor: d.processingMinor,
      overhead_minor: d.overheadMinor, unit_cost_minor: exact === null ? null : s(exact), cost_known: costKnown, profit_product_id: null,
      note: 'Materials move from raw/packaging inventory to finished-goods inventory (no expense). Labour/processing/overhead are capitalised into the batch.' },
  });
  await log(tx, ctx, 'production.completed', 'production_order', o.id, { number: o.number, good: s(good), lot: lotId });
  return lotId;
}

export async function cancelProduction(tx: Tx, ctx: Ctx, id: string) {
  const o = await orderOf(tx, ctx, id);
  if (!['draft', 'approved', 'materials_reserved'].includes(o.status)) throw new Error('Only orders that have not started can be cancelled');
  if (o.status === 'materials_reserved') {
    const op = await openOp(tx, ctx, 'production.unreserve', { type: 'production_order', id });
    for (const m of await tx`select * from supply.production_materials where production_order_id = ${id}`)
      await shift(tx, ctx, op, { itemId: m.item_id, lotId: m.lot_id, from: { warehouseId: o.warehouse_id, bucket: 'reserved' }, to: { warehouseId: o.warehouse_id, bucket: 'available' }, qty: q(m.qty_reserved), type: 'unreserve', refType: 'production_order', refId: id });
  }
  await tx`update supply.production_orders set status = 'cancelled' where id = ${id}`;
  await log(tx, ctx, 'production.cancelled', 'production_order', id, { number: o.number });
}

/** Yield and variance figures for a completed order. */
export function productionMetrics(o: { planned_qty: string; actual_output_qty: string | null; rejected_qty: string | null }) {
  const planned = q(o.planned_qty), good = q(o.actual_output_qty ?? '0'), rej = q(o.rejected_qty ?? '0');
  const pct = (a: Q, b: Q) => (b === 0n ? null : Number((a * 10000n) / b) / 100);
  return { yieldPct: pct(good, planned), wastePct: pct(rej, good + rej), varianceUnits: s(good - planned) };
}

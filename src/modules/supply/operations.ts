/** Everyday warehouse actions: add stock, reserve, damage, transfers, stock counts. */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { q, s, costOf, type Q } from './qty';
import { toBase } from './units';
import { itemOf, log, move, newLot, nextNo, openOp, pickFefo, shift, warehouseOf, REASON_CODES } from './stock';
import { requestFinance } from './finance';
import type { Ctx } from './access';

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const decimal = z.string().trim().regex(/^\d+(\.\d{1,6})?$/, 'Enter a number');
const optDate = date.optional().nullable().or(z.literal('')).transform((v) => v || null);
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);

// ---------------------------------------------------------------------------
// Add stock (opening balances, found stock) with a required reason
// ---------------------------------------------------------------------------
export const AddStockSchema = z.object({
  itemId: uuid, warehouseId: uuid, qty: decimal, unit: z.string().min(1), reason: z.enum(Object.keys(REASON_CODES) as [keyof typeof REASON_CODES]),
  unitCost: decimal.optional().nullable(), costUnit: z.string().optional().nullable(), lotCode: optText(80), supplierLot: optText(80),
  mfgDate: optDate, expiryDate: optDate, note: optText(500), qcHold: z.boolean().default(false), idempotencyKey: optText(100),
});
export async function addStock(tx: Tx, ctx: Ctx, input: z.input<typeof AddStockSchema>) {
  const d = AddStockSchema.parse(input);
  if (d.reason === 'other' && !d.note) throw new Error('Explain the reason in the note');
  const op = await openOp(tx, ctx, 'add_stock', null, d.idempotencyKey, d.note);
  if (op.existing) return op.id;
  const it = await itemOf(tx, ctx.brandId, d.itemId);
  await warehouseOf(tx, ctx.brandId, d.warehouseId);
  const qty = toBase(d.qty, d.unit, it.base_unit, it.packs);
  if (qty <= 0n) throw new Error('Quantity must be more than zero');
  const { pricePerBase } = await import('./units');
  const cost = d.unitCost ? pricePerBase(q(d.unitCost) * 100n, d.costUnit ?? d.unit, it.base_unit, it.packs) : it.standard_cost;
  const hold = d.qcHold || it.requires_qc && d.reason !== 'opening';
  const lotId = await newLot(tx, ctx, { itemId: it.id, source: d.reason === 'opening' ? 'opening' : 'adjustment', unitCostMinor: cost, code: d.lotCode, supplierLot: d.supplierLot,
    mfgDate: d.mfgDate, expiryDate: d.expiryDate, qcStatus: hold ? 'awaiting' : 'not_required', notes: d.note });
  await move(tx, ctx, op, { itemId: it.id, lotId, warehouseId: d.warehouseId, bucket: hold ? 'quality_hold' : 'available', qty, type: d.reason === 'opening' ? 'opening' : 'adjustment', reason: d.reason });
  if (hold) await tx`insert into supply.inspections (brand_id, number, lot_id, warehouse_id, source_type, source_id, qty_inspected)
    values (${ctx.brandId}, ${await nextNo(tx, ctx.brandId, 'QC')}, ${lotId}, ${d.warehouseId}, 'return', ${op.id}, ${s(qty)})`;
  await log(tx, ctx, 'stock.added', 'lot', lotId, { sku: it.sku, qty: s(qty), reason: d.reason });
  return lotId;
}

// ---------------------------------------------------------------------------
// Reservations (customer orders, production) — available -> reserved, FEFO, never below zero
// ---------------------------------------------------------------------------
export async function reserve(tx: Tx, ctx: Ctx, a: { itemId: string; warehouseId: string; qty: Q; refType: string; refId: string; key?: string }) {
  const op = await openOp(tx, ctx, 'reserve', { type: a.refType, id: a.refId }, a.key);
  if (op.existing) return [];
  const picks = await pickFefo(tx, ctx.brandId, a.itemId, a.warehouseId, 'available', a.qty);
  for (const p of picks) await shift(tx, ctx, op, { itemId: a.itemId, lotId: p.lotId, from: { warehouseId: a.warehouseId, bucket: 'available' }, to: { warehouseId: a.warehouseId, bucket: 'reserved' }, qty: p.qty, type: 'reserve', refType: a.refType, refId: a.refId });
  return picks;
}

/** Enters the cost of a lot that was added before its cost was known. A cost already recorded is never changed here. */
export async function setLotCost(tx: Tx, ctx: Ctx, lotId: string, unitCost: string) {
  const cost = decimal.parse(unitCost);
  if (q(cost) <= 0n) throw new Error('Enter a cost above zero');
  const [l] = await tx`update supply.lots set unit_cost_minor = ${s(q(cost) * 100n)} where id = ${lotId} and brand_id = ${ctx.brandId} and unit_cost_minor is null returning code`;
  if (!l) throw new Error('This lot already has a cost');
  await log(tx, ctx, 'lot.cost_set', 'lot', lotId, { code: l.code, unitCost: cost });
}

/** Customer order shipped: reserved stock leaves inventory (Shopify already decremented its own count). */
export async function shipReserved(tx: Tx, ctx: Ctx, a: { itemId: string; warehouseId: string; qty: Q; refType: string; refId: string; key?: string }) {
  const op = await openOp(tx, ctx, 'ship', { type: a.refType, id: a.refId }, a.key);
  if (op.existing) return;
  const picks = await pickFefo(tx, ctx.brandId, a.itemId, a.warehouseId, 'reserved', a.qty);
  for (const p of picks) await move(tx, ctx, op, { itemId: a.itemId, lotId: p.lotId, warehouseId: a.warehouseId, bucket: 'reserved', qty: -p.qty, type: 'sale', refType: a.refType, refId: a.refId });
}

// ---------------------------------------------------------------------------
// Damage: report (available -> damaged), approve (write off + Profit request) or reject (back to available)
// ---------------------------------------------------------------------------
export const DamageSchema = z.object({
  itemId: uuid, warehouseId: uuid, qty: decimal, unit: z.string().min(1), lotId: uuid.optional().nullable(),
  reason: z.enum(['broken', 'printing_defect', 'transport_damage', 'expired', 'manufacturing_waste', 'lost', 'contaminated', 'other']),
  department: optText(80), description: optText(1000), evidencePaths: z.array(z.string()).default([]), recoveryMinor: z.number().int().nonnegative().default(0), idempotencyKey: optText(100),
});
export async function reportDamage(tx: Tx, ctx: Ctx, input: z.input<typeof DamageSchema>) {
  const d = DamageSchema.parse(input);
  const op = await openOp(tx, ctx, 'damage', null, d.idempotencyKey);
  if (op.existing) return [];
  const it = await itemOf(tx, ctx.brandId, d.itemId);
  const qty = toBase(d.qty, d.unit, it.base_unit, it.packs);
  const picks = await pickFefo(tx, ctx.brandId, it.id, d.warehouseId, 'available', qty, d.lotId);
  const ids: string[] = [];
  for (const p of picks) {
    const number = await nextNo(tx, ctx.brandId, 'DMG');
    const [r] = await tx`insert into supply.damage_records (brand_id, number, warehouse_id, item_id, lot_id, quantity, unit_cost_minor, reason, department, description, evidence_paths, recovery_minor, reported_by)
      values (${ctx.brandId}, ${number}, ${d.warehouseId}, ${it.id}, ${p.lotId}, ${s(p.qty)}, ${p.unitCost ?? it.standard_cost}, ${d.reason}, ${d.department}, ${d.description}, ${d.evidencePaths}, ${d.recoveryMinor}, ${ctx.userId}) returning id`;
    await shift(tx, ctx, op, { itemId: it.id, lotId: p.lotId, from: { warehouseId: d.warehouseId, bucket: 'available' }, to: { warehouseId: d.warehouseId, bucket: 'damaged' }, qty: p.qty, type: 'damage', reason: d.reason, refType: 'damage', refId: r!.id });
    ids.push(r!.id);
    await log(tx, ctx, 'damage.reported', 'damage', r!.id, { number, sku: it.sku, qty: s(p.qty) });
  }
  return ids;
}

/** Approve = write off (stock leaves damaged) and ask Profit to book the loss. Reject = it was fine, back to available. */
export async function decideDamage(tx: Tx, ctx: Ctx, id: string, decision: 'approve' | 'reject', disposition: 'write_off' | 'return_to_supplier' | 'rework' | 'dispose' = 'write_off') {
  const [r] = await tx`select d.*, i.sku, i.name, i.kind from supply.damage_records d join supply.items i on i.id = d.item_id where d.id = ${id} and d.brand_id = ${ctx.brandId} for update of d`;
  if (!r) throw new Error('Unknown damage record');
  if (r.status !== 'reported') throw new Error('Already decided');
  const op = await openOp(tx, ctx, `damage.${decision}`, { type: 'damage', id });
  const qty = q(r.quantity);
  if (decision === 'reject') {
    await shift(tx, ctx, op, { itemId: r.item_id, lotId: r.lot_id, from: { warehouseId: r.warehouse_id, bucket: 'damaged' }, to: { warehouseId: r.warehouse_id, bucket: 'available' }, qty, type: 'damage_reversal', refType: 'damage', refId: id });
  } else {
    await move(tx, ctx, op, { itemId: r.item_id, lotId: r.lot_id, warehouseId: r.warehouse_id, bucket: 'damaged', qty: -qty, type: disposition === 'return_to_supplier' ? 'return_to_supplier' : 'write_off', reason: r.reason, refType: 'damage', refId: id });
    const loss = costOf(qty, r.unit_cost_minor);
    const [st] = await tx`select currency from supply.settings where brand_id = ${ctx.brandId}`;
    await requestFinance(tx, ctx, {
      kind: 'write_off', key: `damage:${id}`, amountMinor: Math.max(0, (loss ?? 0) - Number(r.recovery_minor)), currency: st?.currency ?? 'PKR', occurredOn: ctx.today, sourceType: 'damage', sourceId: id,
      payload: { number: r.number, sku: r.sku, item: r.name, item_kind: r.kind, qty: s(qty), unit_cost_minor: r.unit_cost_minor, cost_known: loss !== null, gross_loss_minor: loss, recovery_minor: Number(r.recovery_minor), reason: r.reason, disposition },
    });
  }
  await tx`update supply.damage_records set status = ${decision === 'approve' ? 'approved' : 'rejected'}, disposition = ${decision === 'approve' ? disposition : null}, approved_by = ${ctx.userId}, decided_at = now() where id = ${id}`;
  await log(tx, ctx, `damage.${decision}d`, 'damage', id, { number: r.number });
}

// ---------------------------------------------------------------------------
// Warehouse transfers: draft -> approved -> dispatched (source down, in transit at destination) -> received
// ---------------------------------------------------------------------------
export const TransferSchema = z.object({
  fromWarehouseId: uuid, toWarehouseId: uuid, carrier: optText(120), trackingNumber: optText(120), expectedArrival: optDate, transportMinor: z.number().int().nonnegative().default(0), notes: optText(1000),
  lines: z.array(z.object({ itemId: uuid, qty: decimal, unit: z.string().min(1) })).min(1).max(50),
});
export async function createTransfer(tx: Tx, ctx: Ctx, input: z.input<typeof TransferSchema>) {
  const d = TransferSchema.parse(input);
  if (d.fromWarehouseId === d.toWarehouseId) throw new Error('Choose two different warehouses');
  await warehouseOf(tx, ctx.brandId, d.fromWarehouseId); await warehouseOf(tx, ctx.brandId, d.toWarehouseId);
  const number = await nextNo(tx, ctx.brandId, 'TRF');
  const [t] = await tx`insert into supply.transfers (brand_id, number, from_warehouse_id, to_warehouse_id, carrier, tracking_number, expected_arrival, transport_minor, notes, created_by, responsible_user_id)
    values (${ctx.brandId}, ${number}, ${d.fromWarehouseId}, ${d.toWarehouseId}, ${d.carrier}, ${d.trackingNumber}, ${d.expectedArrival}, ${d.transportMinor}, ${d.notes}, ${ctx.userId}, ${ctx.userId}) returning id`;
  for (const l of d.lines) {
    const it = await itemOf(tx, ctx.brandId, l.itemId);
    await tx`insert into supply.transfer_lines (brand_id, transfer_id, item_id, qty_requested) values (${ctx.brandId}, ${t!.id}, ${it.id}, ${s(toBase(l.qty, l.unit, it.base_unit, it.packs))})`;
  }
  await log(tx, ctx, 'transfer.created', 'transfer', t!.id, { number });
  return t!.id as string;
}

export async function approveTransfer(tx: Tx, ctx: Ctx, id: string) {
  const [t] = await tx`update supply.transfers set status = 'approved' where id = ${id} and brand_id = ${ctx.brandId} and status = 'draft' returning number`;
  if (!t) throw new Error('Only a draft transfer can be approved');
  await log(tx, ctx, 'transfer.approved', 'transfer', id, { number: t.number });
}

/** Picks lots FEFO at the source. Source stock leaves immediately; it is in transit (owned, valued) at the destination. */
export async function dispatchTransfer(tx: Tx, ctx: Ctx, id: string, dispatchedOn: string) {
  const [t] = await tx`select * from supply.transfers where id = ${id} and brand_id = ${ctx.brandId} for update`;
  if (!t) throw new Error('Unknown transfer');
  if (t.status !== 'approved') throw new Error('Approve the transfer before dispatching it');
  const dest = await warehouseOf(tx, ctx.brandId, t.to_warehouse_id);
  if (dest.status === 'inactive') throw new Error('The destination warehouse is inactive');
  const op = await openOp(tx, ctx, 'transfer.dispatch', { type: 'transfer', id });
  const lines = await tx`select * from supply.transfer_lines where transfer_id = ${id} and lot_id is null`;
  for (const l of lines) {
    const picks = await pickFefo(tx, ctx.brandId, l.item_id, t.from_warehouse_id, 'available', q(l.qty_requested));
    let first = true;
    for (const p of picks) {
      let lineId = l.id;
      if (first) await tx`update supply.transfer_lines set lot_id = ${p.lotId}, qty_requested = ${s(p.qty)}, qty_dispatched = ${s(p.qty)} where id = ${l.id}`;
      else { const [n] = await tx`insert into supply.transfer_lines (brand_id, transfer_id, item_id, lot_id, qty_requested, qty_dispatched) values (${ctx.brandId}, ${id}, ${l.item_id}, ${p.lotId}, ${s(p.qty)}, ${s(p.qty)}) returning id`; lineId = n!.id; }
      first = false;
      await shift(tx, ctx, op, { itemId: l.item_id, lotId: p.lotId, from: { warehouseId: t.from_warehouse_id, bucket: 'available' }, to: { warehouseId: t.to_warehouse_id, bucket: 'in_transit' }, qty: p.qty, type: 'transfer_out', refType: 'transfer_line', refId: lineId });
    }
  }
  await tx`update supply.transfers set status = 'dispatched', dispatched_on = ${dispatchedOn} where id = ${id}`;
  await log(tx, ctx, 'transfer.dispatched', 'transfer', id, { number: t.number });
}

export const TransferReceiveSchema = z.object({
  transferId: uuid, receivedOn: date,
  lines: z.array(z.object({ lineId: uuid, received: decimal.default('0'), damaged: decimal.default('0'), missing: decimal.default('0') })).min(1),
});
/** Received goods become available at the destination; damaged and missing go to damaged with a damage record for approval. */
export async function receiveTransfer(tx: Tx, ctx: Ctx, input: z.input<typeof TransferReceiveSchema>) {
  const d = TransferReceiveSchema.parse(input);
  const [t] = await tx`select * from supply.transfers where id = ${d.transferId} and brand_id = ${ctx.brandId} for update`;
  if (!t) throw new Error('Unknown transfer');
  if (!['dispatched', 'partially_received'].includes(t.status)) throw new Error('This transfer is not in transit');
  const op = await openOp(tx, ctx, 'transfer.receive', { type: 'transfer', id: t.id });
  const wh = t.to_warehouse_id;
  for (const l of d.lines) {
    const [tl] = await tx`select tl.*, l.unit_cost_minor from supply.transfer_lines tl join supply.lots l on l.id = tl.lot_id where tl.id = ${l.lineId} and tl.transfer_id = ${t.id} for update of tl`;
    if (!tl) throw new Error('That line is not on this transfer');
    const rec = q(l.received), dmg = q(l.damaged), mis = q(l.missing);
    const open = q(tl.qty_dispatched) - q(tl.qty_received) - q(tl.qty_damaged) - q(tl.qty_missing);
    if (rec + dmg + mis > open) throw new Error(`Only ${s(open)} is still in transit on this line`);
    const base = { itemId: tl.item_id, lotId: tl.lot_id, refType: 'transfer_line', refId: tl.id };
    if (rec > 0n) await shift(tx, ctx, op, { ...base, from: { warehouseId: wh, bucket: 'in_transit' }, to: { warehouseId: wh, bucket: 'available' }, qty: rec, type: 'transfer_in' });
    for (const [qty, reason] of [[dmg, 'transport_damage'], [mis, 'missing_in_transit']] as const) {
      if (qty <= 0n) continue;
      const [r] = await tx`insert into supply.damage_records (brand_id, number, warehouse_id, item_id, lot_id, quantity, unit_cost_minor, reason, source_type, source_id, reported_by)
        values (${ctx.brandId}, ${await nextNo(tx, ctx.brandId, 'DMG')}, ${wh}, ${tl.item_id}, ${tl.lot_id}, ${s(qty)}, ${tl.unit_cost_minor}, ${reason}, 'transfer', ${t.id}, ${ctx.userId}) returning id`;
      await shift(tx, ctx, op, { ...base, from: { warehouseId: wh, bucket: 'in_transit' }, to: { warehouseId: wh, bucket: 'damaged' }, qty, type: 'transit_loss', reason, refType: 'damage', refId: r!.id });
    }
    await tx`update supply.transfer_lines set qty_received = qty_received + ${s(rec)}, qty_damaged = qty_damaged + ${s(dmg)}, qty_missing = qty_missing + ${s(mis)} where id = ${tl.id}`;
  }
  const [rem] = await tx`select coalesce(sum(qty_dispatched - qty_received - qty_damaged - qty_missing), 0) > 0 as open, bool_or(qty_damaged + qty_missing > 0) as discrepancy from supply.transfer_lines where transfer_id = ${t.id}`;
  await tx`update supply.transfers set status = ${rem!.open ? 'partially_received' : rem!.discrepancy ? 'received' : 'reconciled'}, received_on = ${d.receivedOn} where id = ${t.id}`;
  await log(tx, ctx, 'transfer.received', 'transfer', t.id, { number: t.number });
}

// ---------------------------------------------------------------------------
// Physical stock counts: snapshot -> enter counts -> approve (adjust variances with a reason)
// ---------------------------------------------------------------------------
export async function startCount(tx: Tx, ctx: Ctx, warehouseId: string, itemIds?: string[]) {
  await warehouseOf(tx, ctx.brandId, warehouseId);
  const number = await nextNo(tx, ctx.brandId, 'CNT');
  const [c] = await tx`insert into supply.stock_counts (brand_id, number, warehouse_id, started_by) values (${ctx.brandId}, ${number}, ${warehouseId}, ${ctx.userId}) returning id`;
  await tx`insert into supply.stock_count_lines (brand_id, count_id, item_id, lot_id, expected_qty)
    select ${ctx.brandId}, ${c!.id}, b.item_id, b.lot_id, b.quantity from supply.balances b
     where b.brand_id = ${ctx.brandId} and b.warehouse_id = ${warehouseId} and b.bucket = 'available' and b.quantity > 0
       and (${itemIds ?? null}::uuid[] is null or b.item_id = any (${itemIds ?? null}::uuid[]))`;
  return c!.id as string;
}
export async function enterCount(tx: Tx, ctx: Ctx, countId: string, entries: { lineId: string; counted: string; reason?: string | null }[]) {
  const [c] = await tx`select status from supply.stock_counts where id = ${countId} and brand_id = ${ctx.brandId}`;
  if (c?.status !== 'open') throw new Error('This count is closed');
  for (const e of entries) {
    if (e.counted === '') continue;
    await tx`update supply.stock_count_lines set counted_qty = ${s(q(e.counted))}, reason_code = ${e.reason ?? null} where id = ${e.lineId} and count_id = ${countId}`;
  }
}
/** Approval adjusts each variance. If stock moved since the count started, the line must be recounted. */
export async function approveCount(tx: Tx, ctx: Ctx, countId: string) {
  const [c] = await tx`select * from supply.stock_counts where id = ${countId} and brand_id = ${ctx.brandId} for update`;
  if (c?.status !== 'open') throw new Error('This count is closed');
  const lines = await tx`select cl.*, coalesce(b.quantity, 0)::text as now_qty, i.sku from supply.stock_count_lines cl join supply.items i on i.id = cl.item_id
    left join supply.balances b on b.lot_id = cl.lot_id and b.warehouse_id = ${c.warehouse_id} and b.bucket = 'available' where cl.count_id = ${countId}`;
  if (lines.some((l) => l.counted_qty === null)) throw new Error('Enter a counted quantity for every line (0 if none)');
  const op = await openOp(tx, ctx, 'count.approve', { type: 'stock_count', id: countId });
  const variances: Record<string, string> = {};
  for (const l of lines) {
    if (q(l.now_qty) !== q(l.expected_qty)) throw new Error(`${l.sku}: stock moved while counting (now ${l.now_qty}, was ${l.expected_qty}). Recount this item.`);
    const v = q(l.counted_qty) - q(l.expected_qty);
    if (v === 0n) continue;
    if (!l.reason_code) throw new Error(`${l.sku}: give a reason for the difference of ${s(v)}`);
    await move(tx, ctx, op, { itemId: l.item_id, lotId: l.lot_id, warehouseId: c.warehouse_id, bucket: 'available', qty: v, type: 'count', reason: l.reason_code, refType: 'stock_count', refId: countId });
    variances[l.sku] = s(v);
  }
  await tx`update supply.stock_counts set status = 'approved', approved_by = ${ctx.userId}, approved_at = now() where id = ${countId}`;
  await log(tx, ctx, 'count.approved', 'stock_count', countId, { number: c.number, variances });
}

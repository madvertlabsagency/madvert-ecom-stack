/**
 * Purchase orders, supplier dispatches (inbound shipments), goods received notes and inspections.
 *
 * Quantity states of a PO line are mutually exclusive and add up:
 *   ordered − cancelled = not yet dispatched + in transit + received (+ damaged/missing on arrival)
 * and received = awaiting inspection + accepted + rejected. On-hand stock changes only at receipt.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { q, s, costOf, div, sum, type Q } from './qty';
import { pricePerBase, toBase } from './units';
import { itemOf, log, move, newLot, nextNo, openOp, shift, warehouseOf } from './stock';
import { requestFinance } from './finance';
import type { Ctx } from './access';

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-08');
const decimal = z.string().trim().regex(/^\d+(\.\d{1,6})?$/, 'Enter a number');
const optDate = date.optional().nullable().or(z.literal('')).transform((v) => v || null);
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const minor = z.number().int().nonnegative().safe();

export const PO_FLOW: Record<string, string[]> = {
  draft: ['approval_required', 'approved', 'cancelled'],
  approval_required: ['approved', 'draft', 'cancelled'],
  approved: ['sent', 'cancelled'],
  sent: ['confirmed', 'cancelled', 'disputed'],
  confirmed: ['in_production', 'ready', 'cancelled', 'disputed'],
  in_production: ['ready', 'cancelled', 'disputed'],
  ready: ['cancelled', 'disputed'],
  disputed: ['confirmed', 'cancelled'],
};
const DISPATCHABLE = ['approved', 'sent', 'confirmed', 'in_production', 'ready', 'partially_dispatched', 'partially_received'];

export const POSchema = z.object({
  supplierId: uuid, warehouseId: uuid, orderDate: date, expectedDispatch: optDate, expectedDelivery: optDate,
  paymentTermsDays: z.number().int().min(0).max(365).optional().nullable(), advanceMinor: minor.default(0), transportMinor: minor.default(0),
  discountMinor: minor.default(0), taxMinor: minor.default(0), qualityRequirements: optText(1000), notes: optText(2000), quotationId: uuid.optional().nullable(),
  // price is per `unit` in major currency units ("12000" PKR per "kg")
  lines: z.array(z.object({ itemId: uuid, qty: decimal, unit: z.string().min(1), price: decimal })).min(1).max(50),
  idempotencyKey: optText(100),
});

export async function createPurchaseOrder(tx: Tx, ctx: Ctx, input: z.input<typeof POSchema>): Promise<string> {
  const d = POSchema.parse(input);
  if (d.idempotencyKey) {
    const [e] = await tx`select ref_id from supply.operations where brand_id = ${ctx.brandId} and idempotency_key = ${d.idempotencyKey}`;
    if (e) return e.ref_id;
  }
  const [sup] = await tx`select id, payment_terms_days from supply.suppliers where id = ${d.supplierId} and brand_id = ${ctx.brandId}`;
  if (!sup) throw new Error('Unknown supplier');
  const wh = await warehouseOf(tx, ctx.brandId, d.warehouseId);
  if (wh.status === 'inactive') throw new Error('That warehouse is inactive');
  const [st] = await tx`select currency from supply.settings where brand_id = ${ctx.brandId}`;
  const lines = [];
  for (const l of d.lines) {
    const it = await itemOf(tx, ctx.brandId, l.itemId);
    const base = toBase(l.qty, l.unit, it.base_unit, it.packs);
    if (base <= 0n) throw new Error('Quantity must be more than zero');
    const unitPrice = pricePerBase(q(l.price) * 100n, l.unit, it.base_unit, it.packs);
    lines.push({ ...l, base, unitPrice, total: costOf(base, unitPrice)! });
  }
  const subtotal = lines.reduce((a, l) => a + l.total, 0);
  const total = subtotal - d.discountMinor + d.taxMinor + d.transportMinor;
  if (total < 0) throw new Error('The discount is larger than the order');
  const number = await nextNo(tx, ctx.brandId, 'PO');
  const [po] = await tx`insert into supply.purchase_orders (brand_id, number, supplier_id, destination_warehouse_id, currency, order_date, expected_dispatch, expected_delivery,
      payment_terms_days, advance_minor, transport_minor, discount_minor, tax_minor, subtotal_minor, total_minor, quality_requirements, quotation_id, notes, created_by)
    values (${ctx.brandId}, ${number}, ${d.supplierId}, ${d.warehouseId}, ${st?.currency ?? 'PKR'}, ${d.orderDate}, ${d.expectedDispatch}, ${d.expectedDelivery},
      ${d.paymentTermsDays ?? sup.payment_terms_days ?? null}, ${d.advanceMinor}, ${d.transportMinor}, ${d.discountMinor}, ${d.taxMinor}, ${subtotal}, ${total},
      ${d.qualityRequirements}, ${d.quotationId ?? null}, ${d.notes}, ${ctx.userId}) returning id`;
  let n = 1;
  for (const l of lines) {
    await tx`insert into supply.purchase_order_lines (brand_id, purchase_order_id, line_no, item_id, order_unit, order_unit_qty, qty_ordered, unit_price_minor, line_total_minor)
      values (${ctx.brandId}, ${po!.id}, ${n++}, ${l.itemId}, ${l.unit}, ${l.qty}, ${s(l.base)}, ${l.unitPrice}, ${l.total})`;
  }
  if (d.idempotencyKey) await openOp(tx, ctx, 'po.create', { type: 'purchase_order', id: po!.id }, d.idempotencyKey);
  await log(tx, ctx, 'po.created', 'purchase_order', po!.id, { number, total });
  return po!.id;
}

async function poOf(tx: Tx, ctx: Ctx, id: string) {
  const [po] = await tx`select * from supply.purchase_orders where id = ${id} and brand_id = ${ctx.brandId} for update`;
  if (!po) throw new Error('Unknown purchase order');
  return po;
}

/** Draft -> approval required (or approved when under the configured threshold). */
export async function submitPurchaseOrder(tx: Tx, ctx: Ctx, id: string) {
  const po = await poOf(tx, ctx, id);
  if (po.status !== 'draft') throw new Error('Only a draft can be submitted');
  const [st] = await tx`select po_approval_threshold_minor from supply.settings where brand_id = ${ctx.brandId}`;
  const threshold = Number(st?.po_approval_threshold_minor ?? 0);
  const auto = threshold > 0 && Number(po.total_minor) <= threshold;
  await setStatus(tx, ctx, po, auto ? 'approved' : 'approval_required');
  if (auto) await commitment(tx, ctx, id);
}

/** Founder (approve capability) approves. Creates an informational commitment for Madvert Profit, never a payment. */
export async function approvePurchaseOrder(tx: Tx, ctx: Ctx, id: string) {
  const po = await poOf(tx, ctx, id);
  if (po.status !== 'approval_required' && po.status !== 'draft') throw new Error('This order is not waiting for approval');
  await setStatus(tx, ctx, po, 'approved');
  await tx`update supply.purchase_orders set approved_by = ${ctx.userId}, approved_at = now() where id = ${id}`;
  await commitment(tx, ctx, id);
}

async function commitment(tx: Tx, ctx: Ctx, id: string) {
  const [po] = await tx`select p.*, s.name as supplier from supply.purchase_orders p join supply.suppliers s on s.id = p.supplier_id where p.id = ${id}`;
  await requestFinance(tx, ctx, {
    kind: 'purchase_commitment', status: 'informational', key: `po:${id}:commitment`, supplierId: po!.supplier_id, amountMinor: Number(po!.total_minor), currency: po!.currency,
    occurredOn: ctx.today, sourceType: 'purchase_order', sourceId: id,
    payload: { po_number: po!.number, supplier: po!.supplier, expected_delivery: po!.expected_delivery, advance_minor: Number(po!.advance_minor), payment_terms_days: po!.payment_terms_days },
  });
}

/** Sent, confirmed, in production, ready, disputed, cancelled. Supplier acknowledgement can update expected dates. */
export async function advancePurchaseOrder(tx: Tx, ctx: Ctx, id: string, to: string, opts: { expectedDispatch?: string | null; expectedDelivery?: string | null; reason?: string | null } = {}) {
  const po = await poOf(tx, ctx, id);
  if (to === 'cancelled') return cancelPurchaseOrder(tx, ctx, id, opts.reason ?? 'Cancelled');
  if (!(PO_FLOW[po.status] ?? []).includes(to)) throw new Error(`A ${po.status.replace('_', ' ')} order cannot move to ${to.replace('_', ' ')}`);
  if (to === 'approved') throw new Error('Use Approve');
  await setStatus(tx, ctx, po, to);
  if (to === 'sent') await tx`update supply.purchase_orders set sent_at = now() where id = ${id}`;
  if (to === 'confirmed') await tx`update supply.purchase_orders set confirmed_at = now() where id = ${id}`;
  if (opts.expectedDispatch !== undefined || opts.expectedDelivery !== undefined) {
    await tx`update supply.purchase_orders set expected_dispatch = coalesce(${opts.expectedDispatch ?? null}, expected_dispatch), expected_delivery = coalesce(${opts.expectedDelivery ?? null}, expected_delivery) where id = ${id}`;
  }
}

/** Cancels whatever has not been dispatched. Dispatched goods still arrive and are received normally. */
export async function cancelPurchaseOrder(tx: Tx, ctx: Ctx, id: string, reason: string) {
  const po = await poOf(tx, ctx, id);
  if (['received', 'closed', 'cancelled'].includes(po.status)) throw new Error('This order can no longer be cancelled');
  await tx`update supply.purchase_order_lines set qty_cancelled = qty_ordered - qty_dispatched where purchase_order_id = ${id}`;
  const [any] = await tx`select coalesce(sum(qty_dispatched), 0) > 0 as dispatched from supply.purchase_order_lines where purchase_order_id = ${id}`;
  if (any!.dispatched) await recomputeStatus(tx, id);
  else await setStatus(tx, ctx, po, 'cancelled');
  await tx`update supply.purchase_orders set cancel_reason = ${reason} where id = ${id}`;
  await tx`update supply.finance_requests set status = 'cancelled' where brand_id = ${ctx.brandId} and source_id = ${id} and kind = 'purchase_commitment' and not ${any!.dispatched}`;
  await log(tx, ctx, 'po.cancelled', 'purchase_order', id, { reason });
}

async function setStatus(tx: Tx, ctx: Ctx, po: Record<string, any>, to: string) {
  await tx`update supply.purchase_orders set status = ${to} where id = ${po.id}`;
  await log(tx, ctx, `po.${to}`, 'purchase_order', po.id, { from: po.status, number: po.number });
}

/** Status that follows from the line quantities (dispatch/receipt progress). */
export async function recomputeStatus(tx: Tx, poId: string) {
  const [r] = await tx`select bool_and(qty_received >= qty_ordered - qty_cancelled) as all_received, bool_or(qty_received > 0) as some_received,
      bool_and(qty_dispatched >= qty_ordered - qty_cancelled) as all_dispatched, bool_or(qty_dispatched > 0) as some_dispatched
    from supply.purchase_order_lines where purchase_order_id = ${poId}`;
  const [open] = await tx`select count(*)::int as n from supply.shipments where purchase_order_id = ${poId} and status in ('in_transit', 'partially_received')`;
  const status = r!.all_received && open!.n === 0 ? 'received' : r!.some_received ? 'partially_received' : r!.all_dispatched ? 'dispatched' : r!.some_dispatched ? 'partially_dispatched' : null;
  if (status) await tx`update supply.purchase_orders set status = ${status} where id = ${poId} and status not in ('closed', 'cancelled')`;
}

export async function closePurchaseOrder(tx: Tx, ctx: Ctx, id: string) {
  const po = await poOf(tx, ctx, id);
  const [open] = await tx`select count(*)::int as n from supply.shipments where purchase_order_id = ${id} and status in ('in_transit', 'partially_received')`;
  if (open!.n > 0) throw new Error('Receive or cancel the open shipments first');
  await tx`update supply.purchase_order_lines set qty_cancelled = qty_ordered - qty_dispatched where purchase_order_id = ${id} and qty_dispatched < qty_ordered - qty_cancelled`;
  await setStatus(tx, ctx, po, 'closed');
  await tx`update supply.purchase_orders set closed_at = now() where id = ${id}`;
}

// ---------------------------------------------------------------------------
// Supplier dispatch -> inbound shipment
// ---------------------------------------------------------------------------
export const DispatchSchema = z.object({
  purchaseOrderId: uuid, dispatchedOn: date, expectedArrival: optDate, origin: optText(120), carrier: optText(120), trackingNumber: optText(120),
  transportMinor: minor.default(0), notes: optText(1000),
  lines: z.array(z.object({ poLineId: uuid, qty: decimal, unit: z.string().optional().nullable() })).min(1),
  idempotencyKey: optText(100),
});

/** Records that the supplier dispatched part or all of a PO. Stock on hand does not change. */
export async function recordDispatch(tx: Tx, ctx: Ctx, input: z.input<typeof DispatchSchema>): Promise<string> {
  const d = DispatchSchema.parse(input);
  if (d.idempotencyKey) {
    const [e] = await tx`select ref_id from supply.operations where brand_id = ${ctx.brandId} and idempotency_key = ${d.idempotencyKey}`;
    if (e) return e.ref_id;
  }
  const po = await poOf(tx, ctx, d.purchaseOrderId);
  if (!DISPATCHABLE.includes(po.status)) throw new Error(`The order is ${po.status.replace('_', ' ')}: approve it before recording a dispatch`);
  const number = await nextNo(tx, ctx.brandId, 'SHP');
  const [sh] = await tx`insert into supply.shipments (brand_id, number, purchase_order_id, origin, destination_warehouse_id, dispatched_on, expected_arrival, carrier, tracking_number, transport_minor, notes, created_by)
    values (${ctx.brandId}, ${number}, ${po.id}, ${d.origin}, ${po.destination_warehouse_id}, ${d.dispatchedOn}, ${d.expectedArrival ?? po.expected_delivery}, ${d.carrier}, ${d.trackingNumber}, ${d.transportMinor}, ${d.notes}, ${ctx.userId}) returning id`;
  for (const l of d.lines) {
    const [pl] = await tx`select * from supply.purchase_order_lines where id = ${l.poLineId} and purchase_order_id = ${po.id} for update`;
    if (!pl) throw new Error('That line is not on this order');
    const it = await itemOf(tx, ctx.brandId, pl.item_id);
    const base = toBase(l.qty, l.unit || pl.order_unit, it.base_unit, it.packs);
    if (base <= 0n) continue;
    const outstanding = q(pl.qty_ordered) - q(pl.qty_cancelled) + q(pl.over_receipt_allowed) - q(pl.qty_dispatched);
    if (base > outstanding) throw new Error(`${it.sku}: dispatching ${s(base)} ${it.base_unit} but only ${s(outstanding)} is outstanding on the order`);
    await tx`update supply.purchase_order_lines set qty_dispatched = qty_dispatched + ${s(base)} where id = ${pl.id}`;
    await tx`insert into supply.shipment_lines (brand_id, shipment_id, po_line_id, item_id, qty_dispatched) values (${ctx.brandId}, ${sh!.id}, ${pl.id}, ${pl.item_id}, ${s(base)})`;
  }
  const [cnt] = await tx`select count(*)::int as n from supply.shipment_lines where shipment_id = ${sh!.id}`;
  if (cnt!.n === 0) throw new Error('Enter a quantity for at least one line');
  await recomputeStatus(tx, po.id);
  if (d.idempotencyKey) await openOp(tx, ctx, 'po.dispatch', { type: 'shipment', id: sh!.id }, d.idempotencyKey);
  await log(tx, ctx, 'shipment.dispatched', 'shipment', sh!.id, { number, po: po.number });
  return sh!.id;
}

// ---------------------------------------------------------------------------
// Goods received note
// ---------------------------------------------------------------------------
export const ReceiveSchema = z.object({
  shipmentId: uuid, receivedOn: date, notes: optText(1000), documentPaths: z.array(z.string()).default([]),
  lines: z.array(z.object({
    shipmentLineId: uuid, received: decimal.default('0'), damaged: decimal.default('0'), missing: decimal.default('0'),
    supplierLot: optText(80), mfgDate: optDate, expiryDate: optDate,
  })).min(1),
  idempotencyKey: optText(100),
});

/** Landed unit cost per base unit: PO price + this shipment's transport cost allocated by dispatched value. */
async function landedUnitCost(tx: Tx, shipmentId: string, shipmentLineId: string): Promise<string> {
  const rows = await tx`select sl.id, sl.qty_dispatched::text as qty, pl.unit_price_minor::text as price, sh.transport_minor
    from supply.shipment_lines sl join supply.purchase_order_lines pl on pl.id = sl.po_line_id join supply.shipments sh on sh.id = sl.shipment_id where sl.shipment_id = ${shipmentId}`;
  const me = rows.find((r) => r.id === shipmentLineId)!;
  const transport = BigInt(rows[0]!.transport_minor);
  if (transport === 0n) return me.price;
  const value = (r: (typeof rows)[number]) => q(r.qty) * q(r.price) / 10n ** 6n; // scaled 1e6
  const total = sum(rows.map(value));
  if (total === 0n) return me.price;
  const share = (transport * 10n ** 6n * value(me)) / total;       // minor, scaled 1e6
  return s(q(me.price) + div(share, q(me.qty)));
}

export async function receiveShipment(tx: Tx, ctx: Ctx, input: z.input<typeof ReceiveSchema>): Promise<string> {
  const d = ReceiveSchema.parse(input);
  const op = await openOp(tx, ctx, 'grn', null, d.idempotencyKey);
  if (op.existing) { const [g] = await tx`select id from supply.grns where id = (select ref_id from supply.operations where id = ${op.id})`; return g!.id; }
  const [sh] = await tx`select * from supply.shipments where id = ${d.shipmentId} and brand_id = ${ctx.brandId} for update`;
  if (!sh) throw new Error('Unknown shipment');
  if (!['in_transit', 'partially_received'].includes(sh.status)) throw new Error('This shipment has already been received');
  const [po] = await tx`select id, number, supplier_id from supply.purchase_orders where id = ${sh.purchase_order_id}`;
  const number = await nextNo(tx, ctx.brandId, 'GRN');
  const [grn] = await tx`insert into supply.grns (brand_id, number, shipment_id, purchase_order_id, warehouse_id, received_on, received_by, notes, document_paths)
    values (${ctx.brandId}, ${number}, ${sh.id}, ${po!.id}, ${sh.destination_warehouse_id}, ${d.receivedOn}, ${ctx.userId}, ${d.notes}, ${d.documentPaths}) returning id`;
  await tx`update supply.operations set ref_type = 'grn', ref_id = ${grn!.id} where id = ${op.id}`;
  const billLines: { item: string; sku: string; kind: string; qty: string; unit_cost_minor: string; amount_minor: number }[] = [];
  for (const l of d.lines) {
    const [sl] = await tx`select * from supply.shipment_lines where id = ${l.shipmentLineId} and shipment_id = ${sh.id} for update`;
    if (!sl) throw new Error('That line is not on this shipment');
    const it = await itemOf(tx, ctx.brandId, sl.item_id);
    const rec = q(l.received), dmg = q(l.damaged), mis = q(l.missing);
    const open = q(sl.qty_dispatched) - q(sl.qty_received) - q(sl.qty_damaged) - q(sl.qty_missing);
    if (rec + dmg + mis > open) throw new Error(`${it.sku}: ${s(rec + dmg + mis)} ${it.base_unit} recorded but only ${s(open)} is still in transit on this shipment. Over-deliveries need an approved tolerance on the order.`);
    if (it.track_expiry && rec > 0n && !l.expiryDate) throw new Error(`${it.sku}: enter the expiry date from the label`);
    await tx`update supply.shipment_lines set qty_received = qty_received + ${s(rec)}, qty_damaged = qty_damaged + ${s(dmg)}, qty_missing = qty_missing + ${s(mis)} where id = ${sl.id}`;
    await tx`update supply.purchase_order_lines set qty_received = qty_received + ${s(rec)} where id = ${sl.po_line_id}`;
    let lotId: string | null = null;
    if (rec > 0n) {
      const cost = await landedUnitCost(tx, sh.id, sl.id);
      lotId = await newLot(tx, ctx, { itemId: it.id, source: 'receipt', sourceId: grn!.id, unitCostMinor: cost, supplierId: po!.supplier_id, supplierLot: l.supplierLot,
        mfgDate: l.mfgDate, expiryDate: l.expiryDate, qcStatus: it.requires_qc ? 'awaiting' : 'not_required' });
      await move(tx, ctx, op, { itemId: it.id, lotId, warehouseId: sh.destination_warehouse_id, bucket: it.requires_qc ? 'quality_hold' : 'available', qty: rec, type: 'receipt', refType: 'grn', refId: grn!.id });
      if (it.requires_qc) {
        await tx`insert into supply.inspections (brand_id, number, lot_id, warehouse_id, source_type, source_id, qty_inspected)
          values (${ctx.brandId}, ${await nextNo(tx, ctx.brandId, 'QC')}, ${lotId}, ${sh.destination_warehouse_id}, 'receipt', ${grn!.id}, ${s(rec)})`;
      } else {
        await tx`update supply.purchase_order_lines set qty_accepted = qty_accepted + ${s(rec)} where id = ${sl.po_line_id}`;
        billLines.push({ item: it.name, sku: it.sku, kind: it.kind, qty: s(rec), unit_cost_minor: cost, amount_minor: costOf(rec, cost)! });
      }
    }
    await tx`insert into supply.grn_lines (brand_id, grn_id, item_id, lot_id, shipment_line_id, qty_received, qty_damaged, qty_missing)
      values (${ctx.brandId}, ${grn!.id}, ${it.id}, ${lotId}, ${sl.id}, ${s(rec)}, ${s(dmg)}, ${s(mis)})`;
  }
  const [rem] = await tx`select coalesce(sum(qty_dispatched - qty_received - qty_damaged - qty_missing), 0) > 0 as open from supply.shipment_lines where shipment_id = ${sh.id}`;
  await tx`update supply.shipments set status = ${rem!.open ? 'partially_received' : 'received'}, arrived_on = coalesce(arrived_on, ${d.receivedOn}) where id = ${sh.id}`;
  await recomputeStatus(tx, po!.id);
  if (billLines.length) await goodsReceivedRequest(tx, ctx, { grnId: grn!.id, key: `grn:${grn!.id}`, supplierId: po!.supplier_id, poNumber: po!.number, grnNumber: number, date: d.receivedOn, lines: billLines });
  await log(tx, ctx, 'grn.posted', 'grn', grn!.id, { number, shipment: sh.number });
  return grn!.id;
}

async function goodsReceivedRequest(tx: Tx, ctx: Ctx, a: { grnId: string; key: string; supplierId: string; poNumber: string; grnNumber: string; date: string; lines: { item: string; sku: string; kind: string; qty: string; unit_cost_minor: string; amount_minor: number }[] }) {
  const [st] = await tx`select currency from supply.settings where brand_id = ${ctx.brandId}`;
  const [sup] = await tx`select name, profit_party_id from supply.suppliers where id = ${a.supplierId}`;
  await requestFinance(tx, ctx, {
    kind: 'goods_received', key: a.key, supplierId: a.supplierId, amountMinor: a.lines.reduce((x, l) => x + l.amount_minor, 0), currency: st?.currency ?? 'PKR',
    occurredOn: a.date, sourceType: 'grn', sourceId: a.grnId,
    payload: { po_number: a.poNumber, grn_number: a.grnNumber, supplier: sup?.name, profit_party_id: sup?.profit_party_id ?? null, lines: a.lines,
      note: 'Accepted quantities at landed cost (PO price plus allocated inbound transport). Not a payment.' },
  });
}

// ---------------------------------------------------------------------------
// Quality inspection
// ---------------------------------------------------------------------------
export const InspectSchema = z.object({
  inspectionId: uuid, decision: z.enum(['under_testing', 'approved', 'conditional', 'rejected', 'partial']),
  accepted: decimal.default('0'), rejected: decimal.default('0'), rejectionReason: optText(500), correctiveAction: optText(500), notes: optText(1000),
});

/**
 * A person with the quality capability decides. Accepted quantity moves from quality hold to available;
 * rejected quantity moves to damaged (pending return to supplier or write-off). AI can never call this.
 */
export async function decideInspection(tx: Tx, ctx: Ctx, input: z.input<typeof InspectSchema>) {
  const d = InspectSchema.parse(input);
  if (!ctx.userId) throw new Error('A person must approve quality decisions');
  const [ins] = await tx`select * from supply.inspections where id = ${d.inspectionId} and brand_id = ${ctx.brandId} for update`;
  if (!ins) throw new Error('Unknown inspection');
  if (!['awaiting', 'under_testing'].includes(ins.status)) throw new Error('This inspection has already been decided');
  if (d.decision === 'under_testing') {
    await tx`update supply.inspections set status = 'under_testing', notes = coalesce(${d.notes}, notes) where id = ${ins.id}`;
    await tx`update supply.lots set qc_status = 'under_testing' where id = ${ins.lot_id}`;
    return;
  }
  const total = q(ins.qty_inspected);
  let acc = q(d.accepted), rej = q(d.rejected);
  if (d.decision === 'approved' || d.decision === 'conditional') { if (acc === 0n && rej === 0n) acc = total; }
  if (d.decision === 'rejected') { if (acc === 0n && rej === 0n) rej = total; }
  if (acc + rej !== total) throw new Error(`Accepted plus rejected must equal the ${s(total)} inspected`);
  if (rej > 0n && !d.rejectionReason) throw new Error('Give a reason for the rejected quantity');
  const [lot] = await tx`select l.*, i.sku, i.name, i.kind from supply.lots l join supply.items i on i.id = l.item_id where l.id = ${ins.lot_id}`;
  const op = await openOp(tx, ctx, 'qc', { type: 'inspection', id: ins.id });
  const ref = { refType: 'inspection', refId: ins.id };
  if (acc > 0n) await shift(tx, ctx, op, { itemId: lot!.item_id, lotId: lot!.id, from: { warehouseId: ins.warehouse_id, bucket: 'quality_hold' }, to: { warehouseId: ins.warehouse_id, bucket: 'available' }, qty: acc, type: 'qc_accept', ...ref });
  if (rej > 0n) {
    await shift(tx, ctx, op, { itemId: lot!.item_id, lotId: lot!.id, from: { warehouseId: ins.warehouse_id, bucket: 'quality_hold' }, to: { warehouseId: ins.warehouse_id, bucket: 'damaged' }, qty: rej, type: 'qc_reject', reason: 'qc_rejected', ...ref });
    await tx`insert into supply.damage_records (brand_id, number, warehouse_id, item_id, lot_id, quantity, unit_cost_minor, reason, description, disposition, source_type, source_id, reported_by)
      values (${ctx.brandId}, ${await nextNo(tx, ctx.brandId, 'DMG')}, ${ins.warehouse_id}, ${lot!.item_id}, ${lot!.id}, ${s(rej)}, ${lot!.unit_cost_minor}, 'qc_rejected', ${d.rejectionReason},
              ${ins.source_type === 'receipt' ? 'return_to_supplier' : 'write_off'}, 'inspection', ${ins.id}, ${ctx.userId})`;
  }
  const status = acc === 0n ? 'rejected' : d.decision === 'conditional' ? 'conditional' : 'approved';
  await tx`update supply.inspections set status = ${status}, qty_accepted = ${s(acc)}, qty_rejected = ${s(rej)}, rejection_reason = ${d.rejectionReason}, corrective_action = ${d.correctiveAction},
      notes = coalesce(${d.notes}, notes), decided_by = ${ctx.userId}, decided_at = now() where id = ${ins.id}`;
  await tx`update supply.lots set qc_status = ${status} where id = ${lot!.id}`;

  if (ins.source_type === 'receipt') {
    const [gl] = await tx`select gl.shipment_line_id, sl.po_line_id from supply.grn_lines gl join supply.shipment_lines sl on sl.id = gl.shipment_line_id where gl.lot_id = ${lot!.id}`;
    await tx`update supply.purchase_order_lines set qty_accepted = qty_accepted + ${s(acc)}, qty_rejected = qty_rejected + ${s(rej)} where id = ${gl!.po_line_id}`;
    if (acc > 0n) {
      const [g] = await tx`select g.id, g.number, g.received_on::text as d, p.number as po, p.supplier_id from supply.grns g join supply.purchase_orders p on p.id = g.purchase_order_id where g.id = ${ins.source_id}`;
      await goodsReceivedRequest(tx, ctx, { grnId: g!.id, key: `qc:${ins.id}`, supplierId: g!.supplier_id, poNumber: g!.po, grnNumber: g!.number, date: ctx.today,
        lines: [{ item: lot!.name, sku: lot!.sku, kind: lot!.kind, qty: s(acc), unit_cost_minor: lot!.unit_cost_minor, amount_minor: costOf(acc, lot!.unit_cost_minor) ?? 0 }] });
    }
  }
  if (ins.source_type === 'production') {
    await tx`update supply.production_orders set status = 'released', released_at = now() where output_lot_id = ${lot!.id} and status = 'quality_control'`;
  }
  await log(tx, ctx, `qc.${status}`, 'inspection', ins.id, { lot: lot!.code, accepted: s(acc), rejected: s(rej) });
}

export type { Q };

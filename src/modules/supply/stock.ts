/**
 * The stock engine. Every physical change is an operation with one or more movements; balances follow by trigger
 * and can never go negative. Nothing here updates or deletes a movement.
 */
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { q, s, sum, type Q } from './qty';
import type { Ctx } from './access';

export type Bucket = 'available' | 'reserved' | 'quality_hold' | 'damaged' | 'wip' | 'in_transit';
export type MovementType = 'opening' | 'adjustment' | 'receipt' | 'qc_accept' | 'qc_reject' | 'reserve' | 'unreserve' | 'issue' | 'consume'
  | 'return_from_wip' | 'produce' | 'transfer_out' | 'transfer_in' | 'transit_loss' | 'damage' | 'damage_reversal' | 'write_off' | 'count'
  | 'sale' | 'return_in' | 'return_to_supplier' | 'release';

export const REASON_CODES = {
  opening: 'Opening balance', found: 'Found during check', correction: 'Correction of an earlier entry', count_variance: 'Physical count difference',
  sample_use: 'Used as sample', lab_test: 'Sent for lab testing', supplier_bonus: 'Free goods from supplier', other: 'Other (explain in note)',
} as const;

export interface Op { id: string; existing: boolean }

/** Starts an operation. A repeated idempotency key returns the earlier operation with existing=true (do nothing). */
export async function openOp(tx: Tx, ctx: Ctx, kind: string, ref?: { type: string; id: string } | null, key?: string | null, note?: string | null): Promise<Op> {
  if (key) {
    const [e] = await tx`select id from supply.operations where brand_id = ${ctx.brandId} and idempotency_key = ${key}`;
    if (e) return { id: e.id, existing: true };
  }
  const [o] = await tx`insert into supply.operations (brand_id, kind, ref_type, ref_id, idempotency_key, note, created_by)
    values (${ctx.brandId}, ${kind}, ${ref?.type ?? null}, ${ref?.id ?? null}, ${key ?? null}, ${note ?? null}, ${ctx.userId}) returning id`;
  return { id: o!.id, existing: false };
}

export interface Move { itemId: string; lotId: string; warehouseId: string; bucket: Bucket; qty: Q; type: MovementType; reason?: string | null; refType?: string | null; refId?: string | null }

export async function move(tx: Tx, ctx: Ctx, op: Op, m: Move) {
  if (m.qty === 0n) return;
  await tx`insert into supply.movements (brand_id, operation_id, item_id, lot_id, warehouse_id, bucket, quantity, movement_type, reason_code, ref_type, ref_id, created_by)
    values (${ctx.brandId}, ${op.id}, ${m.itemId}, ${m.lotId}, ${m.warehouseId}, ${m.bucket}, ${s(m.qty)}, ${m.type}, ${m.reason ?? null}, ${m.refType ?? null}, ${m.refId ?? null}, ${ctx.userId})`;
}

/** Moves quantity between buckets (and optionally warehouses): one negative and one positive movement. */
export async function shift(tx: Tx, ctx: Ctx, op: Op, a: { itemId: string; lotId: string; from: { warehouseId: string; bucket: Bucket }; to: { warehouseId: string; bucket: Bucket }; qty: Q; type: MovementType; reason?: string | null; refType?: string | null; refId?: string | null }) {
  if (a.qty <= 0n) throw new Error('Quantity must be more than zero');
  await move(tx, ctx, op, { ...a, warehouseId: a.from.warehouseId, bucket: a.from.bucket, qty: -a.qty });
  await move(tx, ctx, op, { ...a, warehouseId: a.to.warehouseId, bucket: a.to.bucket, qty: a.qty });
}

export async function nextNo(tx: Tx, brandId: string, prefix: string): Promise<string> {
  const [r] = await tx`select supply.next_number(${brandId}, ${prefix}) as n`;
  return `${prefix}-${String(r!.n).padStart(4, '0')}`;
}

export interface LotIn { itemId: string; source: 'opening' | 'receipt' | 'production' | 'adjustment' | 'return'; sourceId?: string | null; unitCostMinor?: string | null; supplierId?: string | null; supplierLot?: string | null; mfgDate?: string | null; expiryDate?: string | null; qcStatus?: string; code?: string | null; notes?: string | null }

export async function newLot(tx: Tx, ctx: Ctx, l: LotIn): Promise<string> {
  const [it] = await tx`select sku, track_expiry from supply.items where id = ${l.itemId} and brand_id = ${ctx.brandId}`;
  if (!it) throw new Error('Unknown item');
  let code = l.code?.trim();
  if (!code) {
    const [n] = await tx`select supply.next_number(${ctx.brandId}, ${'lot:' + it.sku}) as n`;
    code = `${it.sku}-${ctx.today.replace(/-/g, '').slice(2)}-${String(n!.n).padStart(3, '0')}`;
  }
  const [r] = await tx`insert into supply.lots (brand_id, item_id, code, supplier_lot, supplier_id, source, source_id, mfg_date, expiry_date, unit_cost_minor, qc_status, notes)
    values (${ctx.brandId}, ${l.itemId}, ${code}, ${l.supplierLot ?? null}, ${l.supplierId ?? null}, ${l.source}, ${l.sourceId ?? null}, ${l.mfgDate ?? null},
            ${l.expiryDate ?? null}, ${l.unitCostMinor ?? null}, ${l.qcStatus ?? 'not_required'}, ${l.notes ?? null}) returning id`;
  return r!.id;
}

export interface Pick { lotId: string; qty: Q; expiry: string | null; unitCost: string | null }

/**
 * Chooses lots to take `qty` from, first-expiry-first-out (then oldest lot first), locking the balance rows so a
 * concurrent operation waits. Throws a clear shortage message when there is not enough.
 */
export async function pickFefo(tx: Tx, brandId: string, itemId: string, warehouseId: string, bucket: Bucket, qty: Q, onlyLot?: string | null): Promise<Pick[]> {
  const rows = await tx`select b.lot_id, b.quantity::text as qty, l.expiry_date::text as expiry, l.unit_cost_minor::text as cost
      from supply.balances b join supply.lots l on l.id = b.lot_id
     where b.brand_id = ${brandId} and b.item_id = ${itemId} and b.warehouse_id = ${warehouseId} and b.bucket = ${bucket} and b.quantity > 0
       and (${onlyLot ?? null}::uuid is null or b.lot_id = ${onlyLot ?? null}::uuid)
       and l.qc_status not in ('rejected', 'recalled', 'quarantined')
     order by l.expiry_date nulls last, l.created_at, l.code
     for update of b`;
  const picks: Pick[] = []; let left = qty;
  for (const r of rows) {
    if (left <= 0n) break;
    const have = q(r.qty); const take = have < left ? have : left;
    picks.push({ lotId: r.lot_id, qty: take, expiry: r.expiry, unitCost: r.cost }); left -= take;
  }
  if (left > 0n) {
    const [it] = await tx`select sku, base_unit from supply.items where id = ${itemId}`;
    const [wh] = await tx`select code from supply.warehouses where id = ${warehouseId}`;
    throw new Error(`Not enough ${it?.sku} in ${wh?.code} (${bucket.replace('_', ' ')}): need ${s(qty)} ${it?.base_unit}, have ${s(qty - left)}`);
  }
  return picks;
}

export const totalOf = (p: Pick[]) => sum(p.map((x) => x.qty));

/** Item with its pack units, scoped to the brand. */
export async function itemOf(tx: Tx, brandId: string, itemId: string) {
  const [it] = await tx`select id, sku, name, kind, base_unit, requires_qc, track_expiry, shelf_life_days, standard_cost_minor::text as standard_cost
    from supply.items where id = ${itemId} and brand_id = ${brandId}`;
  if (!it) throw new Error('Unknown item');
  const packs = await tx`select code, to_base::text from supply.item_units where item_id = ${itemId}`;
  return { ...it, packs: packs.map((p) => ({ code: p.code as string, to_base: p.to_base as string })) } as {
    id: string; sku: string; name: string; kind: string; base_unit: 'g' | 'ml' | 'pc'; requires_qc: boolean; track_expiry: boolean; shelf_life_days: number | null; standard_cost: string | null; packs: { code: string; to_base: string }[];
  };
}

export async function warehouseOf(tx: Tx, brandId: string, id: string) {
  const [w] = await tx`select id, code, name, status, country from supply.warehouses where id = ${id} and brand_id = ${brandId}`;
  if (!w) throw new Error('Unknown warehouse');
  return w as { id: string; code: string; name: string; status: string; country: string };
}

export async function log(tx: Tx, ctx: Ctx, action: string, entityType: string, entityId: string, details: Record<string, unknown> = {}) {
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, actorKind: ctx.userId ? 'user' : 'system', action: `supply.${action}`, entityType, entityId, details });
}

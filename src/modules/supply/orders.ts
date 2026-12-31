/**
 * Shopify orders take stock, inside the ERP only (nothing is written to Shopify). Track imports the orders; every run
 * compares what each order needs with what its own movements already did, and moves only the difference:
 *  - open order: available -> reserved. A bundle takes its components through its active kit BOM.
 *  - edited or cancelled before dispatch: the order's own reserved lots go back to available.
 *  - dispatched: the order's reserved lots leave (movement type 'sale').
 *  - cancelled or returned after dispatch: never restocked here. A person checks the goods and adds them.
 * Orders placed before `supply.settings.orders_from` are ignored, so an opening count is never reduced by older orders.
 * An order is all or nothing; one that cannot be handled is listed in `orders_review` and tried again on the next run.
 */
import type { Tx } from '@/core/db';
import type { OrderAmounts } from '@/modules/profit/shopify';
import { q, s, type Q } from './qty';
import { requirements } from './bom';
import { log, move, openOp, shift } from './stock';
import { reserve } from './operations';
import { activeBom, createBom } from './production';
import type { Ctx } from './access';

const REF = 'shopify_order';
const RETURN_NOTICE_DAYS = 14;
const norm = (v: string | null | undefined) => (v ?? '').trim().toLowerCase();

export interface OrderStockResult { reserved: number; released: number; shipped: number; unchanged: number; review: { order: string; why: string }[] }
interface Held { itemId: string; lotId: string; warehouseId: string; qty: Q }

export async function syncOrderStock(tx: Tx, brandId: string, today: string): Promise<OrderStockResult | 'skipped'> {
  const [st] = await tx`select orders_from, is_demo from supply.settings where brand_id = ${brandId}`;
  if (!st?.orders_from || st.is_demo) return 'skipped';
  await tx`select pg_advisory_xact_lock(hashtextextended(${'supply.orders:' + brandId}, 0))`;
  const ctx: Ctx = { brandId, userId: null, today };
  const res: OrderStockResult = { reserved: 0, released: 0, shipped: 0, unchanged: 0, review: [] };

  const [wh] = await tx`select id from supply.warehouses where brand_id = ${brandId} and status = 'active' order by fulfillment_enabled desc, created_at, code limit 1`;
  const items = await tx`select id, sku, name, kind, shopify_variant_id from supply.items where brand_id = ${brandId} and is_active and kind in ('finished_good', 'bundle')`;
  const itemFor = (l: OrderAmounts['lines'][0]) => items.find((i) => l.variantId && i.shopify_variant_id === l.variantId)
    ?? items.find((i) => l.sku && norm(i.sku) === norm(l.sku)) ?? items.find((i) => norm(i.name) === norm(l.title));

  // An order that already took stock is followed to its end, even if the start moment is moved later.
  const orders = await tx`
    select o.id, o.order_number, o.order_status, o.amounts,
           case when sh.n > 0 then sh.sent else coalesce(lower(o.fulfillment_status), '') = 'fulfilled' end as dispatched,
           coalesce(sh.returned, false) as returned,
           greatest(o.cancelled_at, sh.returned_at) > now() - make_interval(days => ${RETURN_NOTICE_DAYS}) as recent
      from track.orders o
      left join lateral (
        select count(*)::int as n, bool_or(s.dispatched_at is not null or s.delivered_at is not null) as sent,
               bool_or(s.current_status = 'returned_to_origin') as returned,
               max(s.current_status_at) filter (where s.current_status = 'returned_to_origin') as returned_at
          from track.shipments s where s.order_id = o.id and (s.current_status <> 'cancelled' or s.dispatched_at is not null)) sh on true
     where o.brand_id = ${brandId} and o.source = 'shopify' and not o.is_demo and o.amounts is not null
       and (o.placed_at >= ${st.orders_from} or exists (select 1 from supply.movements m where m.brand_id = o.brand_id and m.ref_type = ${REF} and m.ref_id = o.id))
     order by o.placed_at, o.order_number`;

  for (const o of orders) {
    const cancelled = o.order_status === 'cancelled';
    try {
      const mine = await tx`select item_id, lot_id, warehouse_id, coalesce(sum(quantity) filter (where bucket = 'reserved'), 0)::text as held, bool_or(movement_type = 'sale') as sold
        from supply.movements where brand_id = ${brandId} and ref_type = ${REF} and ref_id = ${o.id} group by 1, 2, 3 order by min(id)`;
      if (mine.some((m) => m.sold)) {
        res.unchanged++;
        if ((cancelled || o.returned) && o.recent) res.review.push({ order: o.order_number, why: `${cancelled ? 'cancelled' : 'returned'} after dispatch: check the goods, then add the good ones back to stock` });
        continue;
      }
      const held: Held[] = mine.map((m) => ({ itemId: m.item_id, lotId: m.lot_id, warehouseId: m.warehouse_id, qty: q(m.held) })).filter((h) => h.qty > 0n);

      const need = new Map<string, Q>();
      if (!cancelled) for (const l of (o.amounts as OrderAmounts).lines) {
        if (l.quantity <= 0) continue;
        const it = itemFor(l);
        if (!it) throw new Error(`"${l.title}" does not match a finished product or bundle in Supply`);
        const qty = q(String(l.quantity));
        if (it.kind !== 'bundle') { need.set(it.id, (need.get(it.id) ?? 0n) + qty); continue; }
        const kit = await activeBom(tx, brandId, it.id);
        if (kit?.kind !== 'kit') throw new Error(`the contents of bundle ${it.sku} are not set`);
        for (const c of requirements(kit, qty)) need.set(c.itemId, (need.get(c.itemId) ?? 0n) + c.required);
      }

      const before = { ...res };
      await tx.savepoint(async (sp) => {
        let released = false, reserved = false;
        for (const itemId of new Set([...need.keys(), ...held.map((h) => h.itemId)])) {
          const lots = held.filter((h) => h.itemId === itemId);
          let diff = (need.get(itemId) ?? 0n) - lots.reduce((t, h) => t + h.qty, 0n);
          if (diff > 0n) {
            if (!wh) throw new Error('there is no active warehouse');
            const picks = await reserve(sp, ctx, { itemId, warehouseId: wh.id, qty: diff, refType: REF, refId: o.id });
            held.push(...picks.map((p) => ({ itemId, lotId: p.lotId, warehouseId: wh.id as string, qty: p.qty })));
            reserved = true;
          } else if (diff < 0n) {
            const op = await openOp(sp, ctx, 'unreserve', { type: REF, id: o.id });
            for (const h of lots) {
              const qty = h.qty < -diff ? h.qty : -diff;
              if (qty === 0n) continue;
              await shift(sp, ctx, op, { itemId, lotId: h.lotId, from: { warehouseId: h.warehouseId, bucket: 'reserved' }, to: { warehouseId: h.warehouseId, bucket: 'available' }, qty, type: 'unreserve', refType: REF, refId: o.id });
              h.qty -= qty; diff += qty;
            }
            released = true;
          }
        }
        const ship = o.dispatched && !cancelled && held.some((h) => h.qty > 0n);
        if (ship) {
          const op = await openOp(sp, ctx, 'ship', { type: REF, id: o.id });
          for (const h of held) await move(sp, ctx, op, { itemId: h.itemId, lotId: h.lotId, warehouseId: h.warehouseId, bucket: 'reserved', qty: -h.qty, type: 'sale', refType: REF, refId: o.id });
        }
        if (reserved) res.reserved++;
        if (released) res.released++;
        if (ship) res.shipped++;
        if (!reserved && !released && !ship) res.unchanged++;
      }).catch((e) => { Object.assign(res, before); throw e; });
    } catch (e) { res.review.push({ order: o.order_number, why: (e as Error).message.slice(0, 200) }); }
  }
  await tx`update supply.settings set orders_checked_at = now(), orders_review = ${tx.json(res.review as never)} where brand_id = ${brandId}`;
  return res;
}

/** Turns order stock on from a moment (the time of the opening count), or off with null. */
export async function setOrderStock(tx: Tx, ctx: Ctx, from: Date | null) {
  const [st] = await tx`select is_demo from supply.settings where brand_id = ${ctx.brandId}`;
  if (!st) throw new Error('Supply is not set up for this brand');
  if (st.is_demo && from) throw new Error('Demo stock never follows real orders');
  if (from && Number.isNaN(from.getTime())) throw new Error('Enter a date and time');
  await tx`update supply.settings set orders_from = ${from}, orders_review = '[]'::jsonb, updated_at = now() where brand_id = ${ctx.brandId}`;
  await log(tx, ctx, from ? 'order_stock.on' : 'order_stock.off', 'settings', ctx.brandId, { from: from?.toISOString() ?? null });
}

/** What one bundle contains. Saved as a new version of its kit BOM; reservations already made keep their quantities until the next run. */
export async function setKit(tx: Tx, ctx: Ctx, bundleId: string, parts: { itemId: string; qty: string }[]) {
  const ids = parts.map((p) => p.itemId);
  const [b] = await tx`select 1 from supply.items where id = ${bundleId} and brand_id = ${ctx.brandId} and kind = 'bundle'`;
  if (!b) throw new Error('Choose a bundle');
  if (!ids.length) throw new Error('Enter how many of each product the bundle contains');
  const rows = await tx`select 1 from supply.items where brand_id = ${ctx.brandId} and kind = 'finished_good' and id in ${tx(ids)}`;
  if (rows.length !== new Set(ids).size || parts.some((p) => q(p.qty) <= 0n)) throw new Error('A bundle contains finished products only, in quantities above zero');
  return createBom(tx, ctx, { itemId: bundleId, kind: 'kit', specStatus: 'unverified', components: parts.map((p) => ({ itemId: p.itemId, qty: s(q(p.qty)), unit: 'pc' })) });
}

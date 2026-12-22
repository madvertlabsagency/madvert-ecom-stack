/**
 * Contract `engage.commerce.v1`: the order facts Engage needs, read from their owner without copying them.
 *
 *  - Live brands: Madvert Track (`track.orders`, `track.order_items`, latest `track.shipments` row for delivery status),
 *    linked to a customer through `engage.order_links`. Track does not store refund amounts yet (the refunds/create
 *    webhook is only logged), so live refunds read as 0 and the UI says refunds are not available.
 *  - Demo brands: `engage.demo_orders` (fictional, demo-only table guarded by a trigger).
 */
import type { Tx } from '@/core/db';
import type { OrderRow } from './metrics';

export async function isDemoBrand(tx: Tx, brandId: string): Promise<boolean> {
  const [b] = await tx`select is_demo from core.brands where id = ${brandId}`;
  return Boolean(b?.is_demo);
}

/** All orders of the brand's customers (or only of the given customers), oldest first. */
export async function loadOrders(tx: Tx, brandId: string, customerIds?: string[]): Promise<OrderRow[]> {
  const [b] = await tx`select timezone, currency, is_demo from core.brands where id = ${brandId}`;
  const tz = (b?.timezone as string) ?? 'Asia/Karachi';
  const cur = String(b?.currency ?? 'PKR').toUpperCase();
  const only = customerIds ?? null;
  if (b?.is_demo) {
    const rows = await tx`
      select o.id, o.customer_id, o.order_ref, (o.placed_at at time zone ${tz})::date::text as day, o.status, (o.delivered_at at time zone ${tz})::date::text as dday,
             o.is_cod, o.total_minor::bigint as total, o.refund_minor::bigint as refund,
             (select json_agg(json_build_object('sku', l.sku, 'title', l.title, 'qty', l.qty) order by l.sku) from engage.demo_order_lines l where l.demo_order_id = o.id) as lines
        from engage.demo_orders o
       where o.brand_id = ${brandId} and (${only}::uuid[] is null or o.customer_id = any(${only}::uuid[]))
       order by o.placed_at`;
    return rows.map((r) => ({ id: r.id, customerId: r.customer_id, ref: r.order_ref, day: r.day, status: r.status, deliveredDay: r.dday ?? null, isCod: r.is_cod,
      totalMinor: Number(r.total), refundMinor: Number(r.refund), lines: (r.lines ?? []) as OrderRow['lines'], source: 'demo' as const }));
  }
  const rows = await tx`
    select o.id, l.customer_id, o.order_number, (o.placed_at at time zone ${tz})::date::text as day, o.order_status, o.is_cod, o.total_amount::text as total, upper(coalesce(o.currency, ${cur})) as currency,
           s.current_status, (s.delivered_at at time zone ${tz})::date::text as dday,
           (select json_agg(json_build_object('sku', coalesce(p.sku, i.variant_id), 'title', i.title, 'qty', i.quantity)) from track.order_items i
              left join profit.products p on p.brand_id = o.brand_id and p.shopify_variant_id = i.variant_id where i.order_id = o.id) as lines
      from engage.order_links l join track.orders o on o.id = l.order_id
      left join lateral (select current_status, delivered_at from track.shipments s where s.order_id = o.id order by s.created_at desc limit 1) s on true
     where l.brand_id = ${brandId} and not o.is_demo and (${only}::uuid[] is null or l.customer_id = any(${only}::uuid[]))
     order by o.placed_at`;
  return rows.map((r) => {
    const status = r.order_status === 'cancelled' || r.current_status === 'cancelled' ? 'cancelled'
      : r.current_status === 'delivered' ? 'delivered' : r.current_status === 'returned_to_origin' ? 'rto' : 'in_transit';
    return { id: r.id, customerId: r.customer_id, ref: r.order_number, day: r.day, status, deliveredDay: status === 'delivered' ? r.dday ?? null : null, isCod: r.is_cod,
      totalMinor: r.currency === cur && r.total !== null ? toMinor(r.total as string) : null, refundMinor: 0, lines: (r.lines ?? []) as OrderRow['lines'], source: 'track' as const };
  });
}

/** "2999.50" -> 299950 without floating point. */
export function toMinor(dec: string): number {
  const [i, f = ''] = dec.trim().split('.');
  const neg = i!.startsWith('-');
  const v = Math.abs(Number(i)) * 100 + Number((f + '00').slice(0, 2));
  return neg ? -v : v;
}

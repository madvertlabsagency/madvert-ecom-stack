/**
 * Contract `growth.commerce.v1`: the order facts Growth needs, read from their owners without copying them.
 *
 *  - Orders, deliveries, returns (RTO), courier charges and COD collections: Madvert Track (`track.orders`,
 *    `track.shipments`, `track.cod_settlements`). Channel/campaign attribution: Growth (`growth.order_attribution`).
 *  - Product cost per unit, effective-dated: Madvert Profit (`profit.product_costs`). A missing cost stays null
 *    (never zero) and makes the result provisional.
 *  - Demo brands read `growth.demo_orders` instead (fictional, demo-only table guarded by a trigger).
 */
import type { Tx } from '@/core/db';
import type { OrderFact, CostModel } from './metrics';

export interface CostBook { at(sku: string, day: string): number | null; skus: string[] }

/** Effective-dated unit costs by SKU (and by Shopify variant id for live orders). */
export async function costBook(tx: Tx, brandId: string): Promise<CostBook & { byVariant: Map<string, string> }> {
  const rows = await tx`select upper(p.sku) as sku, p.shopify_variant_id, c.effective_from::text as d, c.unit_cost_minor::bigint as cost
    from profit.products p left join profit.product_costs c on c.product_id = p.id where p.brand_id = ${brandId} order by 1, c.effective_from`;
  const by = new Map<string, { d: string; cost: number }[]>();
  const byVariant = new Map<string, string>();
  for (const r of rows) {
    if (r.shopify_variant_id) byVariant.set(String(r.shopify_variant_id), r.sku as string);
    if (!by.has(r.sku as string)) by.set(r.sku as string, []);
    if (r.d) by.get(r.sku as string)!.push({ d: r.d as string, cost: Number(r.cost) });
  }
  return {
    skus: [...by.keys()], byVariant,
    at(sku, day) {
      const list = by.get(sku.toUpperCase());
      if (!list) return null;
      let v: number | null = null;
      for (const x of list) if (x.d <= day) v = x.cost;
      return v;
    },
  };
}

export async function costModel(tx: Tx, brandId: string): Promise<CostModel & { courier: number; rto: number; packaging: number }> {
  const [s] = await tx`select ad_tax_bp, payment_fee_bp, cod_fee_bp, damage_rate_bp, default_courier_cost_minor::bigint as courier, default_rto_cost_minor::bigint as rto, default_packaging_cost_minor::bigint as pack from growth.settings where brand_id = ${brandId}`;
  return { adTaxBp: s?.ad_tax_bp ?? 0, paymentFeeBp: s?.payment_fee_bp ?? 0, codFeeBp: s?.cod_fee_bp ?? 0, damageRateBp: s?.damage_rate_bp ?? 0, courier: Number(s?.courier ?? 0), rto: Number(s?.rto ?? 0), packaging: Number(s?.pack ?? 0) };
}

export async function isDemo(tx: Tx, brandId: string): Promise<boolean> {
  const [b] = await tx`select is_demo from core.brands where id = ${brandId}`;
  return Boolean(b?.is_demo);
}

/** All orders placed between from and to (brand calendar days), as OrderFacts. */
export async function loadOrders(tx: Tx, brandId: string, from: string, to: string): Promise<OrderFact[]> {
  const book = await costBook(tx, brandId);
  const cm = await costModel(tx, brandId);
  if (await isDemo(tx, brandId)) {
    const rows = await tx`select day::text, status, gross_minor::bigint as gross, discount_minor::bigint as disc, shipping_charged_minor::bigint as ship, courier_cost_minor::bigint as courier,
        rto_cost_minor::bigint as rto, refund_minor::bigint as refund, collected_minor::bigint as collected, is_cod, channel, campaign_id, creative_id, product_sku, is_new_customer, customer_key, market, qty
      from growth.demo_orders where brand_id = ${brandId} and day between ${from} and ${to}`;
    return rows.map((r) => {
      const unit = book.at(r.product_sku as string, r.day as string);
      return { day: r.day as string, status: r.status as OrderFact['status'], netMinor: Number(r.gross) - Number(r.disc), shippingChargedMinor: Number(r.ship), cogsMinor: unit === null ? null : unit * Number(r.qty),
        packagingMinor: cm.packaging, courierMinor: Number(r.courier), rtoCostMinor: Number(r.rto), refundMinor: Number(r.refund), collectedMinor: Number(r.collected), isCod: Boolean(r.is_cod),
        channel: r.channel as string, campaignId: (r.campaign_id as string) ?? null, creativeId: (r.creative_id as string) ?? null, productSku: r.product_sku as string, isNewCustomer: Boolean(r.is_new_customer),
        customerKey: r.customer_key as string, market: r.market as string, qty: Number(r.qty) };
    });
  }
  // Live: Track orders (never demo rows), the latest shipment's status, COD settlement, attribution, line items.
  const [b] = await tx`select timezone from core.brands where id = ${brandId}`;
  const tz = (b?.timezone as string) ?? 'Asia/Karachi';
  const rows = await tx`
    with o as (
      select o.*, (o.placed_at at time zone ${tz})::date as day,
             row_number() over (partition by coalesce(o.shopify_customer_id, o.id::text) order by o.placed_at) as nth
        from track.orders o where o.brand_id = ${brandId} and not o.is_demo)
    select o.id, o.day::text, o.total_amount::float8 as total, o.is_cod, o.order_status, o.nth, o.shopify_customer_id, coalesce(o.ship_country, 'PK') as market,
           s.current_status, cs.courier_charges::float8 as courier, cs.settled_amount::float8 as settled,
           a.channel, a.campaign_id, a.is_new_customer,
           (select json_agg(json_build_object('v', i.variant_id, 'q', i.quantity)) from track.order_items i where i.order_id = o.id) as items
      from o
      left join lateral (select current_status from track.shipments s where s.order_id = o.id order by s.created_at desc limit 1) s on true
      left join lateral (select courier_charges, settled_amount from track.cod_settlements c join track.shipments sh on sh.id = c.shipment_id where sh.order_id = o.id limit 1) cs on true
      left join growth.order_attribution a on a.order_id = o.id
     where o.day between ${from} and ${to}`;
  return rows.map((r) => {
    const items = (r.items ?? []) as { v: string | null; q: number }[];
    let cogs: number | null = 0; let sku = 'UNKNOWN'; let qty = 0;
    for (const it of items) {
      const s = it.v ? book.byVariant.get(String(it.v)) : undefined;
      const unit = s ? book.at(s, r.day as string) : null;
      if (s && sku === 'UNKNOWN') sku = s;
      qty += it.q;
      cogs = unit === null || cogs === null ? null : cogs + unit * it.q;
    }
    if (!items.length) cogs = null;
    const st = r.order_status === 'cancelled' || r.current_status === 'cancelled' ? 'cancelled'
      : r.current_status === 'delivered' ? 'delivered' : r.current_status === 'returned_to_origin' ? 'rto' : 'in_transit';
    const net = Math.round(Number(r.total ?? 0) * 100);
    const collected = r.is_cod ? Math.round(Number(r.settled ?? 0) * 100) : st === 'cancelled' ? 0 : net;
    return { day: r.day as string, status: st as OrderFact['status'], netMinor: net, shippingChargedMinor: 0, cogsMinor: cogs, packagingMinor: cm.packaging,
      courierMinor: r.courier !== null && r.courier !== undefined ? Math.round(Number(r.courier) * 100) : cm.courier, rtoCostMinor: st === 'rto' ? cm.rto : 0, refundMinor: 0, collectedMinor: collected,
      isCod: Boolean(r.is_cod), channel: (r.channel as string) ?? 'unknown', campaignId: (r.campaign_id as string) ?? null, creativeId: null, productSku: sku,
      isNewCustomer: r.is_new_customer ?? Number(r.nth) === 1, customerKey: (r.shopify_customer_id as string) ?? (r.id as string), market: String(r.market).slice(0, 2).toUpperCase(), qty: qty || 1 };
  });
}

/** Delivery rate over the last 90 days of resolved parcels; used to value orders still in transit. */
export function expectedDeliveryRate(orders: OrderFact[]): number {
  let d = 0, r = 0;
  for (const o of orders) { if (o.status === 'delivered') d++; else if (o.status === 'rto') r++; }
  return d + r >= 20 ? d / (d + r) : 0.8;
}

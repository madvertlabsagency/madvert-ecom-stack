import type { Tx } from '@/core/db';
import { VIEWS } from './status';

export interface Filters { brandId: string; tz?: string; from: Date; to: Date; courier?: string | null; city?: string | null; status?: string | null; includeDemo?: boolean }

/**
 * Metric definitions (also in docs/ANALYTICS.md). "Cohort" = shipments created in the date range that match the
 * courier/city/status filters. Nothing is estimated or fabricated: every number is a query over stored rows.
 */
export const METRIC_DEFINITIONS: Record<string, string> = {
  total_orders: 'Orders placed in the period.',
  total_shipments: 'Shipments (parcels) created in the period.',
  awaiting_fulfillment: 'Cohort shipments whose current status is before courier pickup.',
  in_transit: 'Cohort shipments currently picked up, in transit, at a facility, delayed or damaged.',
  out_for_delivery: 'Cohort shipments currently out for delivery.',
  delivered: 'Cohort shipments currently delivered.',
  failed_attempts: 'Cohort shipments currently in a failed-attempt status (attempted, customer unavailable, address issue).',
  delayed: 'Cohort shipments with an open "delayed" exception (courier delay or past SLA).',
  rto: 'Cohort shipments in the return flow (return requested, returning, returned).',
  pending_cod: 'Sum of outstanding COD on delivered cohort shipments not yet settled and not overdue.',
  overdue_cod: 'Sum of outstanding COD on cohort shipments past their expected settlement date.',
  avg_delivery_days: 'Average of (delivered_at − dispatched_at) in days, over cohort shipments that were delivered.',
  delivery_success_rate: 'Delivered ÷ (delivered + returned to origin + lost), over cohort shipments that reached one of those outcomes.',
  first_attempt_rate: 'Delivered with no failed attempt ÷ all delivered, over the cohort.',
  rto_rate: 'Shipments in the return flow ÷ dispatched shipments, over the cohort.',
  courier_cost_per_delivery: 'Courier charges + deductions from settlement evidence ÷ delivered shipments that have settlement evidence.',
};

export async function dashboard(tx: Tx, f: Filters) {
  const demo = f.includeDemo ?? false;
  const courier = f.courier || null, city = f.city || null, status = f.status || null;
  const cohort = tx`
    select * from track.v_shipment_facts v
     where v.brand_id = ${f.brandId} and v.created_at >= ${f.from} and v.created_at < ${f.to}
       and (v.is_demo = false or ${demo})
       and (${courier}::text is null or v.provider_code = ${courier} or v.courier_connection_id::text = ${courier})
       and (${city}::text is null or lower(v.city) = lower(${city}))
       and (${status}::text is null or v.current_status = ${status})`;

  const inList = (k: keyof typeof VIEWS) => VIEWS[k]!.statuses!;
  const [k] = await tx`
    with c as (${cohort})
    select
      (select count(*) from track.orders o where o.brand_id = ${f.brandId} and o.placed_at >= ${f.from} and o.placed_at < ${f.to} and (o.is_demo = false or ${demo}))::int as total_orders,
      count(*)::int as total_shipments,
      count(*) filter (where current_status = any(${inList('awaiting')}))::int as awaiting_fulfillment,
      count(*) filter (where current_status = any(${inList('in_transit')}))::int as in_transit,
      count(*) filter (where current_status = 'out_for_delivery')::int as out_for_delivery,
      count(*) filter (where current_status = 'delivered')::int as delivered,
      count(*) filter (where current_status = any(${inList('failed')}))::int as failed_attempts,
      (select count(distinct e.shipment_id) from track.shipment_exceptions e where e.kind = 'delayed' and e.status <> 'resolved' and e.shipment_id in (select id from c))::int as delayed,
      count(*) filter (where current_status = any(${inList('rto')}))::int as rto,
      round(avg(transit_days) filter (where current_status = 'delivered')::numeric, 2) as avg_delivery_days,
      count(*) filter (where current_status = 'delivered')::numeric
        / nullif(count(*) filter (where current_status in ('delivered', 'returned_to_origin', 'lost')), 0) as delivery_success_rate,
      count(*) filter (where first_attempt_delivered)::numeric / nullif(count(*) filter (where current_status = 'delivered'), 0) as first_attempt_rate,
      count(*) filter (where current_status = any(${inList('rto')}))::numeric / nullif(count(*) filter (where dispatched_at is not null), 0) as rto_rate,
      (select sum(cs.courier_charges + cs.deductions) from track.cod_settlements cs where cs.shipment_id in (select id from c where current_status = 'delivered') and cs.settled_on is not null)
        / nullif((select count(*) from track.cod_settlements cs where cs.shipment_id in (select id from c where current_status = 'delivered') and cs.settled_on is not null), 0) as courier_cost_per_delivery,
      (select coalesce(sum(cs.outstanding_amount), 0) from track.cod_settlements cs where cs.shipment_id in (select id from c) and cs.status in ('pending', 'partially_settled')) as pending_cod,
      (select count(*) from track.cod_settlements cs where cs.shipment_id in (select id from c) and cs.status in ('pending', 'partially_settled'))::int as pending_cod_count,
      (select coalesce(sum(cs.outstanding_amount), 0) from track.cod_settlements cs where cs.shipment_id in (select id from c) and cs.status = 'overdue') as overdue_cod,
      (select count(*) from track.cod_settlements cs where cs.shipment_id in (select id from c) and cs.status = 'overdue')::int as overdue_cod_count
    from c`;

  const byCity = await tx`with c as (${cohort})
    select coalesce(nullif(city, ''), 'Unknown') as city, count(*)::int as shipments,
           count(*) filter (where current_status = 'delivered')::int as delivered,
           count(*) filter (where current_status = any(${inList('rto')}))::int as rto
      from c group by 1 order by 2 desc limit 15`;

  const byCourier = await tx`with c as (${cohort})
    select coalesce(courier_name, provider_code) as courier, provider_code, count(*)::int as shipments,
           count(*) filter (where current_status = 'delivered')::int as delivered,
           count(*) filter (where current_status = any(${inList('rto')}))::int as rto,
           count(*) filter (where current_status = any(${inList('failed')}))::int as failed,
           round(avg(transit_days) filter (where current_status = 'delivered')::numeric, 2) as avg_days,
           count(*) filter (where first_attempt_delivered)::numeric / nullif(count(*) filter (where current_status = 'delivered'), 0) as first_attempt_rate
      from c group by 1, 2 order by 3 desc`;

  const daily = await tx`with c as (${cohort})
    select to_char(date_trunc('day', created_at at time zone ${f.tz ?? 'Asia/Karachi'}), 'YYYY-MM-DD') as day, count(*)::int as created,
           count(*) filter (where current_status = 'delivered')::int as delivered
      from c group by 1 order by 1`;

  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    kpis: Object.fromEntries(Object.entries(k ?? {}).map(([key, v]) => [key, num(v)])) as Record<string, number | null>,
    byCity: [...byCity], byCourier: byCourier.map((r: Record<string, any>) => ({ ...r, courier: String(r.courier), shipments: Number(r.shipments), delivered: Number(r.delivered), failed: Number(r.failed), rto: Number(r.rto), first_attempt_rate: num(r.first_attempt_rate), avg_days: num(r.avg_days) })), daily: [...daily],
  };
}

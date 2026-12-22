/**
 * Recomputes engage.customer_stats from orders (Track or demo). Deterministic: run it as often as you like.
 */
import type { Tx } from '@/core/db';
import { loadOrders } from './commerce';
import { computeStats, productIntervals, type OrderRow } from './metrics';
import { resolveRules } from './rules';
import { COMPLAINT_CATEGORIES } from './support';

export async function refreshStats(tx: Tx, brandId: string, today: string): Promise<{ customers: number; orders: number }> {
  const [st] = await tx`select rules from engage.settings where brand_id = ${brandId}`;
  const rules = resolveRules(st?.rules);
  const orders = await loadOrders(tx, brandId);
  const intervals = productIntervals(orders, rules.minIntervalSamples);
  const byCustomer = new Map<string, OrderRow[]>();
  for (const o of orders) { if (!byCustomer.has(o.customerId)) byCustomer.set(o.customerId, []); byCustomer.get(o.customerId)!.push(o); }
  const complaints = new Map<string, number>((await tx`
    select customer_id, count(*)::int as n from engage.tickets
     where brand_id = ${brandId} and customer_id is not null and status not in ('resolved', 'closed') and category = any(${COMPLAINT_CATEGORIES})
     group by customer_id`).map((r) => [r.customer_id as string, r.n as number]));
  const customers = await tx`select id from engage.customers where brand_id = ${brandId} and status = 'active'`;
  const rows = customers.map((c) => {
    const s = computeStats(byCustomer.get(c.id) ?? [], { today, rules, productInterval: intervals, openComplaints: complaints.get(c.id) ?? 0 });
    return {
      customer_id: c.id, orders: s.orders, valid_orders: s.validOrders, delivered: s.delivered, rto: s.rto, cancelled: s.cancelled,
      revenue_minor: s.revenueMinor, delivered_revenue_minor: s.deliveredRevenueMinor, refund_minor: s.refundMinor, other_currency_orders: s.otherCurrencyOrders,
      first_order_at: s.firstOrderDay, last_order_at: s.lastOrderDay, last_delivered_at: s.lastDeliveredDay, avg_interval_days: s.avgIntervalDays, expected_next_on: s.expectedNextOn,
      r_score: s.r, f_score: s.f, m_score: s.m, rfm_segment: s.rfmSegment, lifecycle: s.lifecycle, risk_score: s.riskScore, risk_reasons: s.riskReasons, skus: s.skus,
    };
  });
  await tx`delete from engage.customer_stats where brand_id = ${brandId}`;
  for (let i = 0; i < rows.length; i += 500) {
    await tx`
      insert into engage.customer_stats (customer_id, brand_id, orders, valid_orders, delivered, rto, cancelled, revenue_minor, delivered_revenue_minor, refund_minor, other_currency_orders,
        first_order_at, last_order_at, last_delivered_at, avg_interval_days, expected_next_on, r_score, f_score, m_score, rfm_segment, lifecycle, risk_score, risk_reasons, skus, computed_at)
      select x.customer_id, ${brandId}, x.orders, x.valid_orders, x.delivered, x.rto, x.cancelled, x.revenue_minor, x.delivered_revenue_minor, x.refund_minor, x.other_currency_orders,
             x.first_order_at::date, x.last_order_at::date, x.last_delivered_at::date, x.avg_interval_days, x.expected_next_on, x.r_score, x.f_score, x.m_score, x.rfm_segment, x.lifecycle, x.risk_score,
             array(select jsonb_array_elements_text(x.risk_reasons)), array(select jsonb_array_elements_text(x.skus)), now()
        from jsonb_to_recordset(${tx.json(rows.slice(i, i + 500) as never)}) as x(customer_id uuid, orders int, valid_orders int, delivered int, rto int, cancelled int, revenue_minor bigint,
             delivered_revenue_minor bigint, refund_minor bigint, other_currency_orders int, first_order_at text, last_order_at text, last_delivered_at text, avg_interval_days numeric,
             expected_next_on date, r_score smallint, f_score smallint, m_score smallint, rfm_segment text, lifecycle text, risk_score smallint, risk_reasons jsonb, skus jsonb)`;
  }
  return { customers: rows.length, orders: orders.length };
}

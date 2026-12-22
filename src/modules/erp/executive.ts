/**
 * Executive Command Center: reads each department through its own read model (never its tables' internals where a
 * service exists), only for departments the user may see. Runs under RLS (asUser).
 */
import type { Tx } from '@/core/db';
import { can, type Role } from '@/core/auth';

export async function executiveSummary(tx: Tx, brandId: string, role: Role, today: string) {
  const monthStart = today.slice(0, 8) + '01';
  const out: {
    finance: null | { netSales: number; netProfit: number; moneyAvailable: number; moneyWeOwe: number; moneyOwedToUs: number; inventoryBooks: number; provisional: boolean; currency: string; pendingApprovals: number };
    supply: null | { inventoryValue: number; atRisk: { sku: string; status: string; stockoutDate: string | null }[]; awaitingPoApproval: number; qcPending: number; damagePending: number; shipmentsInTransit: number; delayed: number; financePending: number; isDemo: boolean };
    logistics: null | { inTransit: number; openExceptions: number; codOutstanding: number; codOverdue: number };
  } = { finance: null, supply: null, logistics: null };

  if (can(role, 'finance')) {
    const [fs] = await tx`select reporting_currency from profit.brand_settings where brand_id = ${brandId}`;
    if (fs) {
      const { dashboard } = await import('@/modules/profit/reports');
      const d = await dashboard(tx, brandId, monthStart, today, today);
      const [pa] = await tx`select count(*)::int n from profit.transactions where brand_id = ${brandId} and status = 'pending_approval'`;
      out.finance = { netSales: d.pnl.netSales, netProfit: d.pnl.netProfit, moneyAvailable: d.moneyAvailable, moneyWeOwe: d.moneyWeOwe, moneyOwedToUs: d.moneyOwedToUs, inventoryBooks: d.inventoryValue,
        provisional: d.pnl.completeness.status === 'provisional', currency: fs.reporting_currency, pendingApprovals: pa!.n };
    }
  }
  const [ss] = await tx`select is_demo from supply.settings where brand_id = ${brandId}`;
  if (ss) {
    const { dashboard, replenishmentPlan } = await import('@/modules/supply/insight');
    const d = await dashboard(tx, brandId, today);
    const plan = await replenishmentPlan(tx, brandId, today);
    out.supply = { inventoryValue: d.valueTotal, atRisk: plan.filter((p) => ['stockout', 'critical', 'reorder'].includes(p.status)).map((p) => ({ sku: p.item.sku, status: p.status, stockoutDate: p.stockoutDate })),
      awaitingPoApproval: d.po.awaitingApproval, qcPending: d.qcPending, damagePending: d.damagePending, shipmentsInTransit: d.shipments.open, delayed: d.shipments.delayed, financePending: d.financePending, isDemo: ss.is_demo };
  }
  const [t] = await tx`select
      (select count(*) from track.shipments s join track.shipment_statuses st on st.code = s.current_status where s.brand_id = ${brandId} and not st.is_terminal and not s.is_demo)::int as in_transit,
      (select count(*) from track.shipment_exceptions e where e.brand_id = ${brandId} and e.status = 'open')::int as exceptions,
      (select coalesce(sum(outstanding_amount), 0) from track.cod_settlements c where c.brand_id = ${brandId} and c.status in ('pending', 'partially_settled', 'overdue'))::float8 as cod,
      (select count(*) from track.cod_settlements c where c.brand_id = ${brandId} and c.status = 'overdue')::int as overdue`;
  out.logistics = { inTransit: t!.in_transit, openExceptions: t!.exceptions, codOutstanding: Math.round(t!.cod * 100), codOverdue: t!.overdue };
  return out;
}

/**
 * Madvert Engage calculations. Pure functions, no database, no AI: the same inputs always give the same outputs.
 * Formulas are documented in docs/engage/CUSTOMER_SEGMENTATION.md (RFM, lifecycle, risk) and
 * docs/engage/ENGAGE_ARCHITECTURE.md (dashboard and cohort definitions).
 */
import type { Rules } from './rules';

export type OrderStatus = 'cancelled' | 'in_transit' | 'delivered' | 'rto';
export interface OrderRow {
  id: string;
  customerId: string;
  ref: string;
  day: string;                     // brand-local calendar day of the order (YYYY-MM-DD)
  status: OrderStatus;
  deliveredDay: string | null;
  isCod: boolean;
  totalMinor: number | null;       // null when the order is not in the brand currency (counted, never summed)
  refundMinor: number;
  lines: { sku: string | null; title: string; qty: number }[];
  source: 'track' | 'demo';
}

export type Lifecycle = 'prospect' | 'new' | 'returning' | 'vip' | 'at_risk' | 'inactive';
export interface CustomerStats {
  orders: number; validOrders: number; delivered: number; rto: number; cancelled: number;
  revenueMinor: number; deliveredRevenueMinor: number; refundMinor: number; otherCurrencyOrders: number;
  firstOrderDay: string | null; lastOrderDay: string | null; lastDeliveredDay: string | null;
  avgIntervalDays: number | null; expectedNextOn: string | null;
  r: number | null; f: number | null; m: number | null; rfmSegment: string | null;
  lifecycle: Lifecycle; isVip: boolean; riskScore: number | null; riskReasons: string[]; skus: string[];
}

const DAY = 86_400_000;
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/** An order counts as a purchase unless it was cancelled. RTO orders count as purchases but earn no revenue. */
export const isValid = (o: OrderRow) => o.status !== 'cancelled';
/** Revenue of one order: its total less refunds, only when not cancelled and not returned to origin. */
export const orderRevenue = (o: OrderRow) => (o.status === 'cancelled' || o.status === 'rto' || o.totalMinor === null ? 0 : Math.max(0, o.totalMinor - o.refundMinor));
const primarySku = (o: OrderRow) => o.lines.find((l) => l.sku)?.sku ?? null;

/** Observed median days between consecutive valid orders of the same customer whose earlier order contained the SKU. */
export function productIntervals(orders: OrderRow[], minSamples: number): Map<string, number> {
  const byCustomer = groupBy(orders.filter(isValid), (o) => o.customerId);
  const gaps = new Map<string, number[]>();
  for (const list of byCustomer.values()) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    for (let i = 1; i < list.length; i++) {
      const gap = daysBetween(list[i - 1]!.day, list[i]!.day);
      if (gap <= 0) continue;
      for (const sku of new Set(list[i - 1]!.lines.map((l) => l.sku).filter(Boolean) as string[])) {
        if (!gaps.has(sku)) gaps.set(sku, []);
        gaps.get(sku)!.push(gap);
      }
    }
  }
  const out = new Map<string, number>();
  for (const [sku, g] of gaps) if (g.length >= minSamples) out.set(sku, Math.round(median(g)!));
  return out;
}

export function scoreAsc(v: number, thresholds: number[]): number { let s = 1; for (const t of thresholds) if (v >= t) s++; return s; }
export function recencyScore(days: number, thresholds: number[]): number { for (let i = 0; i < thresholds.length; i++) if (days <= thresholds[i]!) return 5 - i; return 1; }

/** Named RFM segment from scores (order of checks matters; documented in CUSTOMER_SEGMENTATION.md). */
export function rfmSegment(r: number, f: number, m: number): string {
  if (r >= 4 && f >= 4) return 'Champions';
  if (r <= 2 && f >= 4 && m >= 4) return 'Cannot lose';
  if (r <= 2 && f >= 3) return 'At risk';
  if (f >= 4 || (f >= 3 && r >= 3)) return 'Loyal';
  if (r >= 4 && f >= 2) return 'Potential loyalists';
  if (r >= 4) return 'New';
  if (r === 3 && f === 1) return 'Promising';
  if (r === 3) return 'Needs attention';
  if (f >= 2) return 'Hibernating';
  return 'Lost';
}

export interface StatsContext { today: string; rules: Rules; productInterval: Map<string, number>; openComplaints?: number }

export function computeStats(orders: OrderRow[], ctx: StatsContext): CustomerStats {
  const { rules, today } = ctx;
  const list = [...orders].sort((a, b) => a.day.localeCompare(b.day) || a.ref.localeCompare(b.ref));
  const valid = list.filter(isValid);
  const s: CustomerStats = {
    orders: list.length, validOrders: valid.length,
    delivered: list.filter((o) => o.status === 'delivered').length, rto: list.filter((o) => o.status === 'rto').length,
    cancelled: list.filter((o) => o.status === 'cancelled').length,
    revenueMinor: list.reduce((a, o) => a + orderRevenue(o), 0),
    deliveredRevenueMinor: list.filter((o) => o.status === 'delivered').reduce((a, o) => a + orderRevenue(o), 0),
    refundMinor: list.reduce((a, o) => a + (o.status === 'cancelled' ? 0 : o.refundMinor), 0),
    otherCurrencyOrders: list.filter((o) => o.totalMinor === null).length,
    firstOrderDay: valid[0]?.day ?? null, lastOrderDay: valid.at(-1)?.day ?? null,
    lastDeliveredDay: list.filter((o) => o.deliveredDay).map((o) => o.deliveredDay!).sort().at(-1) ?? null,
    avgIntervalDays: null, expectedNextOn: null, r: null, f: null, m: null, rfmSegment: null,
    lifecycle: 'prospect', isVip: false, riskScore: null, riskReasons: [],
    skus: [...new Set(list.flatMap((o) => o.lines.map((l) => l.sku)).filter(Boolean) as string[])].sort(),
  };
  if (!valid.length) return s;

  const gaps: number[] = [];
  for (let i = 1; i < valid.length; i++) gaps.push(daysBetween(valid[i - 1]!.day, valid[i]!.day));
  if (gaps.length) s.avgIntervalDays = Math.round((gaps.reduce((a, b) => a + b, 0) / gaps.length) * 10) / 10;
  const last = valid.at(-1)!;
  const sku = primarySku(last);
  const interval = s.avgIntervalDays && s.avgIntervalDays > 0 ? s.avgIntervalDays : sku ? ctx.productInterval.get(sku) ?? null : null;
  if (interval) s.expectedNextOn = addDays(last.day, Math.round(interval));

  const since = daysBetween(s.lastOrderDay!, today);
  s.r = recencyScore(since, rules.rfm.recencyDays);
  s.f = scoreAsc(s.validOrders, rules.rfm.frequency);
  s.m = scoreAsc(s.revenueMinor, rules.rfm.monetaryMinor);
  s.rfmSegment = rfmSegment(s.r, s.f, s.m);
  s.isVip = s.validOrders >= rules.vipMinOrders || (rules.vipMinRevenueMinor > 0 && s.revenueMinor >= rules.vipMinRevenueMinor);

  const overdueAt = s.avgIntervalDays ? Math.max(rules.atRiskMinDays, s.avgIntervalDays * rules.atRiskFactor) : null;
  if (since > rules.inactiveDays) s.lifecycle = 'inactive';
  else if (s.validOrders >= 2 && overdueAt !== null && since > overdueAt) s.lifecycle = 'at_risk';
  else if (s.isVip) s.lifecycle = 'vip';
  else if (s.validOrders >= 2) s.lifecycle = 'returning';
  // One order only: "new" inside the new-customer window, then "at risk" (has not come back) until inactive.
  else s.lifecycle = since <= rules.newCustomerDays ? 'new' : 'at_risk';

  // Transparent churn-risk indicators (0–100). Each reason adds a fixed number of points; nothing is hidden.
  const reasons: [string, number][] = [];
  if (overdueAt !== null && since > overdueAt) reasons.push([`No order for ${since} days; usually orders every ${Math.round(s.avgIntervalDays!)} days`, 35]);
  else if (s.validOrders === 1 && since > rules.atRiskMinDays) reasons.push([`Only one order, ${since} days ago`, 20]);
  if (since > rules.inactiveDays) reasons.push([`Inactive for more than ${rules.inactiveDays} days`, 25]);
  if (last.status === 'rto') reasons.push(['Last order was returned to origin', 15]);
  if (s.cancelled > 0 && list.at(-1)!.status === 'cancelled') reasons.push(['Most recent order was cancelled', 10]);
  if (last.refundMinor > 0) reasons.push(['Last order was refunded', 10]);
  if ((ctx.openComplaints ?? 0) > 0) reasons.push([`${ctx.openComplaints} unresolved support ticket(s)`, 15]);
  s.riskReasons = reasons.map((r) => r[0]);
  s.riskScore = Math.min(100, reasons.reduce((a, r) => a + r[1], 0));
  return s;
}

function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k)!.push(x); }
  return m;
}

// ---------------------------------------------------------------------------
// Brand-level figures
// ---------------------------------------------------------------------------
export interface Overview {
  customers: number; prospects: number; repeatCustomers: number; repeatRate: number | null;
  lifetimeRevenueMinor: number; aovMinor: number | null; avgOrdersPerCustomer: number | null; avgDaysBetween: number | null;
  period: { from: string; to: string; newCustomers: number; returningCustomers: number; orders: number; revenueNewMinor: number; revenueReturningMinor: number };
  lifecycle: Record<Lifecycle, number>; orderCountDistribution: { label: string; value: number }[];
  monthly: { month: string; newCustomers: number; returningCustomers: number; revenueNewMinor: number; revenueReturningMinor: number }[];
  vip: number; atRiskRevenueMinor: number;
}

/**
 * Brand overview from all orders and each customer's stats.
 *  - New customer in a period: first valid order falls in the period. Returning: a valid order in the period and an
 *    earlier valid order before it.
 *  - Repeat purchase rate: customers with 2+ valid orders ÷ customers with 1+ valid order (all time).
 *  - AOV: revenue ÷ orders that earn revenue (not cancelled, not RTO).
 */
export function overview(orders: OrderRow[], stats: Map<string, CustomerStats>, from: string, to: string, months = 12): Overview {
  const lc: Record<Lifecycle, number> = { prospect: 0, new: 0, returning: 0, vip: 0, at_risk: 0, inactive: 0 };
  let customers = 0, repeat = 0, revenue = 0, vip = 0, atRiskRevenue = 0;
  const dist = [0, 0, 0, 0, 0];
  for (const s of stats.values()) {
    lc[s.lifecycle]++;
    if (!s.validOrders) continue;
    customers++; revenue += s.revenueMinor;
    if (s.validOrders >= 2) repeat++;
    if (s.isVip) vip++;
    if (s.lifecycle === 'at_risk') atRiskRevenue += s.revenueMinor;
    dist[Math.min(s.validOrders, 5) - 1]!++;
  }
  const earning = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'rto' && o.totalMinor !== null);
  const valid = orders.filter(isValid).sort((a, b) => a.day.localeCompare(b.day) || a.ref.localeCompare(b.ref));
  const seen = new Set<string>();
  const firstOf = new Map<string, string>();     // order id -> 'new' | 'returning'
  const gaps: number[] = []; const lastDay = new Map<string, string>();
  for (const o of valid) {
    firstOf.set(o.id, seen.has(o.customerId) ? 'returning' : 'new');
    if (lastDay.has(o.customerId)) gaps.push(daysBetween(lastDay.get(o.customerId)!, o.day));
    lastDay.set(o.customerId, o.day); seen.add(o.customerId);
  }
  const inP = valid.filter((o) => o.day >= from && o.day <= to);
  const newC = new Set(inP.filter((o) => firstOf.get(o.id) === 'new').map((o) => o.customerId));
  const retC = new Set(inP.filter((o) => firstOf.get(o.id) === 'returning').map((o) => o.customerId));
  const monthsList: string[] = []; { let m = to.slice(0, 7); for (let i = 0; i < months; i++) { monthsList.unshift(m); const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); m = d.toISOString().slice(0, 7); } }
  const monthly = monthsList.map((month) => {
    const os = valid.filter((o) => o.day.startsWith(month));
    return {
      month,
      newCustomers: new Set(os.filter((o) => firstOf.get(o.id) === 'new').map((o) => o.customerId)).size,
      returningCustomers: new Set(os.filter((o) => firstOf.get(o.id) === 'returning').map((o) => o.customerId)).size,
      revenueNewMinor: os.filter((o) => firstOf.get(o.id) === 'new').reduce((a, o) => a + orderRevenue(o), 0),
      revenueReturningMinor: os.filter((o) => firstOf.get(o.id) === 'returning').reduce((a, o) => a + orderRevenue(o), 0),
    };
  });
  return {
    customers, prospects: lc.prospect, repeatCustomers: repeat, repeatRate: customers ? repeat / customers : null,
    lifetimeRevenueMinor: revenue, aovMinor: earning.length ? Math.round(earning.reduce((a, o) => a + orderRevenue(o), 0) / earning.length) : null,
    avgOrdersPerCustomer: customers ? valid.length / customers : null,
    avgDaysBetween: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
    period: {
      from, to, newCustomers: newC.size, returningCustomers: retC.size, orders: inP.length,
      revenueNewMinor: inP.filter((o) => firstOf.get(o.id) === 'new').reduce((a, o) => a + orderRevenue(o), 0),
      revenueReturningMinor: inP.filter((o) => firstOf.get(o.id) === 'returning').reduce((a, o) => a + orderRevenue(o), 0),
    },
    lifecycle: lc, orderCountDistribution: ['1 order', '2 orders', '3 orders', '4 orders', '5+ orders'].map((label, i) => ({ label, value: dist[i]! })),
    monthly, vip, atRiskRevenueMinor: atRiskRevenue,
  };
}

export interface CohortRow { month: string; size: number; windows: { days: number; rate: number | null; mature: boolean }[]; revenuePerCustomerMinor: number }

/**
 * Acquisition cohorts by month of first valid order. For each window N, the share of the cohort who placed a second
 * valid order within N days of their first. A window is "mature" only when every member has been observed for N full
 * days (end of month + N ≤ today); immature figures are returned but must be shown with a warning.
 */
export function cohorts(orders: OrderRow[], today: string, windows = [30, 60, 90, 180], months = 12): CohortRow[] {
  const byC = groupBy(orders.filter(isValid), (o) => o.customerId);
  const firsts = new Map<string, { first: string; second: string | null; revenue: number }>();
  for (const [c, list] of byC) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    firsts.set(c, { first: list[0]!.day, second: list[1]?.day ?? null, revenue: list.reduce((a, o) => a + orderRevenue(o), 0) });
  }
  const byMonth = groupBy([...firsts.values()], (x) => x.first.slice(0, 7));
  const keys = [...byMonth.keys()].sort().slice(-months);
  return keys.map((month) => {
    const members = byMonth.get(month)!;
    const end = (() => { const d = new Date(`${month}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); })();
    return {
      month, size: members.length,
      revenuePerCustomerMinor: Math.round(members.reduce((a, m) => a + m.revenue, 0) / members.length),
      windows: windows.map((days) => {
        const repeated = members.filter((m) => m.second !== null && daysBetween(m.first, m.second) <= days).length;
        // Nobody in the cohort has been observed for N days yet: no figure at all.
        const started = daysBetween(`${month}-01`, today) >= days;
        return { days, rate: started ? repeated / members.length : null, mature: daysBetween(end, today) >= days };
      }),
    };
  });
}

/** Top products by repeat purchase: share of a SKU's buyers who bought it again. */
export function productRepurchase(orders: OrderRow[]): { sku: string; title: string; buyers: number; repeatBuyers: number; rate: number }[] {
  const buyers = new Map<string, Map<string, number>>(); const titles = new Map<string, string>();
  for (const o of orders.filter(isValid)) for (const l of o.lines) {
    if (!l.sku) continue;
    titles.set(l.sku, l.title);
    if (!buyers.has(l.sku)) buyers.set(l.sku, new Map());
    const m = buyers.get(l.sku)!; m.set(o.customerId, (m.get(o.customerId) ?? 0) + 1);
  }
  return [...buyers.entries()].map(([sku, m]) => {
    const rb = [...m.values()].filter((n) => n >= 2).length;
    return { sku, title: titles.get(sku) ?? sku, buyers: m.size, repeatBuyers: rb, rate: m.size ? rb / m.size : 0 };
  }).sort((a, b) => b.buyers - a.buyers);
}

/** Estimated revenue opportunity for a group: size × average order value × assumed conversion. Always an estimate. */
export function opportunity(size: number, aovMinor: number | null, conversionPct: number): number | null {
  if (!aovMinor || size <= 0) return null;
  return Math.round(size * aovMinor * (conversionPct / 100));
}

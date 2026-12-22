/**
 * Engage report documents, rendered by Madvert Profit's PDF / Excel / CSV renderer. Customer lists are pseudonymous
 * (code, first name, city, stage): no email, phone or address ever leaves through an export. Money columns are only
 * included for roles with 'finance'.
 */
import type { Tx } from '@/core/db';
import type { ReportDoc, Row } from '@/modules/profit/report-docs';
import { dashboard, loadFacts } from './queries';
import { GroupSchema, members } from './segments';
import { CATEGORIES } from './support';
import type { Rules } from './rules';

export const ENGAGE_REPORTS = {
  customers: 'Customer list (pseudonymous)',
  retention: 'Retention and cohort report',
  support: 'Support performance report',
  growth: 'Monthly customer growth review',
} as const;
export type EngageReportKey = keyof typeof ENGAGE_REPORTS;

interface Args { brandId: string; brandName: string; currency: string; today: string; timezone: string; rules: Rules; money: boolean; segmentId?: string | null; isDemo: boolean }
const pct = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 10);

export async function buildEngageReport(tx: Tx, key: EngageReportKey, a: Args): Promise<ReportDoc> {
  const base = { key, title: ENGAGE_REPORTS[key], brand: a.brandName, currency: a.currency, periodLabel: `as of ${a.today}`,
    generatedAt: new Date().toLocaleString('en-GB', { timeZone: a.timezone, dateStyle: 'medium', timeStyle: 'short' }) + ` (${a.timezone})`, status: a.isDemo ? 'Demo data (fictional)' : 'Live' };
  const notes = ['Source: Madvert Engage. Revenue excludes cancelled and returned-to-origin orders.', ...(a.money ? [] : ['Money columns hidden for your role.'])];
  if (key === 'customers') {
    let facts = await loadFacts(tx, a.brandId, a.today, a.rules);
    let title: string = base.title;
    if (a.segmentId) {
      const [s] = await tx`select name, definition, marketing_channel from engage.segments where id = ${a.segmentId} and brand_id = ${a.brandId}`;
      if (!s) throw new Error('Segment not found');
      facts = members(facts, GroupSchema.parse(s.definition), s.marketing_channel).included;
      title = `Segment: ${s.name}`;
    }
    const cols = [{ label: 'Code', kind: 'text' as const }, { label: 'Name', kind: 'text' as const }, { label: 'City', kind: 'text' as const }, { label: 'Stage', kind: 'text' as const }, { label: 'RFM', kind: 'text' as const },
      { label: 'Orders', kind: 'number' as const }, ...(a.money ? [{ label: 'Lifetime revenue', kind: 'money' as const }] : []), { label: 'Days since last order', kind: 'number' as const },
      { label: 'Email consent', kind: 'text' as const }, { label: 'WhatsApp consent', kind: 'text' as const }];
    const rows: Row[] = facts.map((c) => ({ cells: [c.code, c.name.split(' ')[0] ?? c.code, c.city, c.lifecycle, c.rfmSegment, c.validOrders, ...(a.money ? [c.revenueMinor] : []), c.daysSinceLastOrder,
      c.suppressed.email ? 'suppressed' : c.consent.email, c.suppressed.whatsapp ? 'suppressed' : c.consent.whatsapp] }));
    return { ...base, title, columns: cols, rows, summary: [{ label: 'Customers', value: facts.length, kind: 'number' }], notes: [...notes, 'First names only; contact details are never exported.'] };
  }
  const d = await dashboard(tx, a.brandId, a.today, a.today.slice(0, 8) + '01', a.today);
  if (key === 'retention') {
    const ws = d.cohorts[0]?.windows.map((w) => w.days) ?? [];
    return { ...base, columns: [{ label: 'First order month', kind: 'text' }, { label: 'Customers', kind: 'number' }, ...ws.map((w) => ({ label: `Repeat within ${w} d (%)`, kind: 'number' as const })), ...(a.money ? [{ label: 'Revenue per customer', kind: 'money' as const }] : [])],
      rows: [...d.cohorts].reverse().map((c) => ({ cells: [c.month, c.size, ...c.windows.map((w) => (w.rate === null ? null : `${pct(w.rate)}${w.mature ? '' : ' (immature)'}` as unknown as number)), ...(a.money ? [c.revenuePerCustomerMinor] : [])] })),
      summary: [{ label: 'Customers', value: d.ov.customers, kind: 'number' }, { label: 'Repeat purchase rate (%)', value: pct(d.ov.repeatRate) ?? '—', kind: 'number' }, { label: 'Average days between orders', value: d.ov.avgDaysBetween ?? '—', kind: 'number' },
        ...(a.money ? [{ label: 'Lifetime revenue', value: d.ov.lifetimeRevenueMinor, kind: 'money' as const }] : [])],
      notes: [...notes, 'Immature cells: some cohort members have not been observed for the full window yet; do not compare them with mature cells.'] };
  }
  if (key === 'support') {
    const rows = await tx`select category, count(*)::int as n, count(*) filter (where status not in ('resolved', 'closed'))::int as open, round(avg(extract(epoch from first_response_at - created_at) / 3600)::numeric, 1)::float8 as fr,
      round(avg(extract(epoch from resolved_at - created_at) / 3600)::numeric, 1)::float8 as rs, round(avg(csat)::numeric, 1)::float8 as csat from engage.tickets where brand_id = ${a.brandId} group by 1 order by 2 desc`;
    return { ...base, columns: [{ label: 'Category', kind: 'text' }, { label: 'Tickets', kind: 'number' }, { label: 'Open', kind: 'number' }, { label: 'Avg first response (h)', kind: 'number' }, { label: 'Avg resolution (h)', kind: 'number' }, { label: 'CSAT (1–5)', kind: 'number' }],
      rows: rows.map((r) => ({ cells: [CATEGORIES[r.category as keyof typeof CATEGORIES] ?? r.category, r.n, r.open, r.fr, r.rs, r.csat] })),
      summary: [{ label: 'Tickets', value: d.support.total, kind: 'number' }, { label: 'Open', value: d.support.open, kind: 'number' }, { label: 'Escalated', value: d.support.escalated, kind: 'number' }, { label: 'CSAT', value: d.support.csatAvg ?? '—', kind: 'number' }], notes };
  }
  return { ...base, columns: [{ label: 'Month', kind: 'text' }, { label: 'New customers', kind: 'number' }, { label: 'Returning customers', kind: 'number' }, ...(a.money ? [{ label: 'Revenue from new', kind: 'money' as const }, { label: 'Revenue from returning', kind: 'money' as const }] : [])],
    rows: d.ov.monthly.map((m) => ({ cells: [m.month, m.newCustomers, m.returningCustomers, ...(a.money ? [m.revenueNewMinor, m.revenueReturningMinor] : [])] })),
    summary: [{ label: 'Customers', value: d.ov.customers, kind: 'number' }, { label: 'VIP', value: d.ov.vip, kind: 'number' }, { label: 'At risk', value: d.ov.lifecycle.at_risk, kind: 'number' }, { label: 'Inactive', value: d.ov.lifecycle.inactive, kind: 'number' }], notes };
}

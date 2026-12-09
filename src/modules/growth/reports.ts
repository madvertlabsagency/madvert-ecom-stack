/**
 * Marketing reports and briefings. The same ReportDoc model as Madvert Profit, so screen, PDF, Excel, CSV and print
 * agree. Briefings are deterministic text built from the engine; Madvert Intelligence may add commentary on top.
 */
import type { Tx } from '@/core/db';
import type { ReportDoc, Row } from '@/modules/profit/report-docs';
import { formatMinor } from '@/modules/profit/money';
import { addDaysIso, comparisonWindows, pctChange } from './metrics';
import { CLASS_LABEL, campaignIntelligence, commandCenter, creativeFatigue, creativePerformance, growthHealth, readinessFor, type PeriodSummary, type Range } from './engine';
import { openAlerts } from './alerts';

export const GROWTH_REPORTS = {
  daily: 'Daily Marketing Briefing', weekly: 'Weekly Growth Report', monthly: 'Monthly Growth Review', campaigns: 'Campaign Profitability Report',
  creatives: 'Creative Performance Report', experiments: 'Experiment Log', alerts: 'Open Marketing Alerts',
} as const;
export type GrowthReportKey = keyof typeof GROWTH_REPORTS;

const pct = (x: number | null, d = 1) => (x === null ? '' : `${(x * 100).toFixed(d)}%`);
const ratio = (x: number | null) => (x === null ? '' : x.toFixed(2));
const chg = (x: number | null) => (x === null ? 'n/a' : `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`);

export function reportRange(key: GrowthReportKey, today: string, custom?: Range): Range {
  if (custom) return custom;
  const w = comparisonWindows(today);
  if (key === 'daily') return w.yesterday;
  if (key === 'weekly') return w.last7;
  if (key === 'monthly') { const end = addDaysIso(w.month.from, -1); return { from: `${end.slice(0, 8)}01`, to: end }; }
  return { from: addDaysIso(today, -29), to: today };
}

function kpiRows(p: PeriodSummary, prev: PeriodSummary | null): Row[] {
  const line = (label: string, a: number | null, b: number | null, kind: 'money' | 'n' | 'pct' | 'ratio'): Row => {
    const fmt = (v: number | null) => (v === null ? '' : kind === 'money' ? v : kind === 'pct' ? pct(v) : kind === 'ratio' ? ratio(v) : v);
    return { cells: [label, fmt(a) as never, prev ? (fmt(b) as never) : null, prev ? chg(pctChange(a, b)) : null] };
  };
  return [
    { cells: ['Revenue and orders', null, null, null], style: 'heading' },
    line('Net revenue (store, excl. cancelled)', p.netRevenue, prev?.netRevenue ?? null, 'money'), line('Delivered revenue', p.deliveredRevenue, prev?.deliveredRevenue ?? null, 'money'),
    line('Cash collected', p.collectedCash, prev?.collectedCash ?? null, 'money'), line('Orders', p.orders, prev?.orders ?? null, 'n'), line('Delivered orders', p.deliveredOrders, prev?.deliveredOrders ?? null, 'n'),
    line('New customers', p.newCustomers, prev?.newCustomers ?? null, 'n'), line('Average order value', p.aov, prev?.aov ?? null, 'money'),
    line('RTO rate (of resolved)', p.rtoRate, prev?.rtoRate ?? null, 'pct'),
    { cells: ['Marketing', null, null, null], style: 'heading' },
    line('Ad spend (platforms)', p.adSpend, prev?.adSpend ?? null, 'money'), line('Ad spend incl. tax', p.adSpendWithTax, prev?.adSpendWithTax ?? null, 'money'),
    line('Other marketing (from Profit)', p.otherMarketing, prev?.otherMarketing ?? null, 'money'), line('Platform-reported revenue (overlaps)', p.platformRevenue, prev?.platformRevenue ?? null, 'money'),
    line('MER (net revenue / ad spend)', p.mer, prev?.mer ?? null, 'ratio'), line('Delivered ROAS', p.deliveredRoas, prev?.deliveredRoas ?? null, 'ratio'),
    line('Meta ROAS (platform)', p.metaRoas, prev?.metaRoas ?? null, 'ratio'), line('Cost per order', p.cpo, prev?.cpo ?? null, 'money'), line('Cost per delivered order', p.cpdo, prev?.cpdo ?? null, 'money'),
    line('New customer acquisition cost', p.cac, prev?.cac ?? null, 'money'),
    { cells: ['Profitability', null, null, null], style: 'heading' },
    line('Contribution before marketing', p.grossProfit, prev?.grossProfit ?? null, 'money'),
    { ...line('Contribution after marketing', p.contributionAfterMarketing, prev?.contributionAfterMarketing ?? null, 'money'), style: 'subtotal' },
    { ...line(`Operating profit${p.opexEstimated ? ' (opex estimated)' : ''}`, p.operatingProfit, prev?.operatingProfit ?? null, 'money'), style: 'total' },
  ];
}

export async function buildGrowthReport(tx: Tx, key: GrowthReportKey, o: { brandId: string; brandName: string; currency: string; today: string; range?: Range }): Promise<ReportDoc> {
  const r = reportRange(key, o.today, o.range);
  const base = { key, title: GROWTH_REPORTS[key], brand: o.brandName, periodLabel: `${r.from} to ${r.to}`, currency: o.currency, generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC' };
  const [demo] = await tx`select is_demo from growth.settings where brand_id = ${o.brandId}`;
  const demoNote = demo?.is_demo ? ['DEMO DATA: every figure in this report is fictional sample data.'] : [];

  if (key === 'daily' || key === 'weekly' || key === 'monthly') {
    const len = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000) + 1;
    const prevR = { from: addDaysIso(r.from, -len), to: addDaysIso(r.from, -1) };
    const cc = await commandCenter(tx, o.brandId, r, o.today);
    const prev = (await commandCenter(tx, o.brandId, prevR, o.today)).cur;
    const intel = await campaignIntelligence(tx, o.brandId, r, o.today);
    const alerts = await openAlerts(tx, o.brandId);
    const rows: Row[] = kpiRows(cc.cur, prev);
    rows.push({ cells: ['Campaigns', null, null, null], style: 'heading' });
    for (const c of intel.filter((x) => x.ad.spend > 0)) rows.push({ cells: [`${c.c.name}: ${CLASS_LABEL[c.cls]}`, c.eff.contributionAfterAds, null, c.cpa === null ? '' : `CPA ${formatMinor(c.cpa, o.currency)}`], indent: 1 });
    const brief = briefingLines(cc.cur, prev, intel, alerts.map((a) => ({ severity: a.severity as string, title: a.title as string })), o.currency);
    return { ...base, status: cc.cur.expectedShare > 0.05 ? 'Provisional (in-transit orders valued at expected delivery rate)' : 'Final for delivered orders',
      columns: [{ label: 'Metric', kind: 'text' }, { label: 'This period', kind: 'money' }, { label: 'Previous period', kind: 'money' }, { label: 'Change', kind: 'text' }], rows,
      summary: [{ label: 'Contribution after marketing', value: cc.cur.contributionAfterMarketing, kind: 'money' }, { label: 'MER', value: ratio(cc.cur.mer), kind: 'text' }, { label: 'Open critical alerts', value: alerts.filter((a) => a.severity === 'critical').length, kind: 'number' }],
      notes: [...demoNote, ...brief, `Previous period: ${prevR.from} to ${prevR.to}.`, 'Ratios are shown as text in the money columns. Platform revenue overlaps between platforms and is not used for profit.'] };
  }
  if (key === 'campaigns') {
    const intel = await campaignIntelligence(tx, o.brandId, r, o.today);
    return { ...base, status: intel.some((c) => c.costMissing) ? 'Provisional (missing product costs)' : 'Complete',
      columns: [{ label: 'Campaign', kind: 'text' }, { label: 'Status', kind: 'text' }, { label: 'Spend', kind: 'money' }, { label: 'Orders', kind: 'number' }, { label: 'CPA', kind: 'money' }, { label: 'Break-even CPA', kind: 'money' },
        { label: 'Platform ROAS', kind: 'text' }, { label: 'Delivered ROAS', kind: 'text' }, { label: 'RTO', kind: 'text' }, { label: 'Contribution after ads', kind: 'money' }],
      rows: intel.map((c) => ({ cells: [c.c.name, CLASS_LABEL[c.cls], c.ad.spend, c.attributedOrders, c.cpa, c.beCpa, ratio(c.ratios.roas), ratio(c.eff.deliveredRoas), pct(c.orders.rtoRate, 0), c.eff.contributionAfterAds] })),
      summary: [{ label: 'Spend', value: intel.reduce((a, c) => a + c.ad.spend, 0), kind: 'money' }, { label: 'Contribution after ads', value: intel.reduce((a, c) => a + c.eff.contributionAfterAds, 0), kind: 'money' }],
      notes: [...demoNote, 'Orders are store orders attributed by UTM/platform IDs, de-duplicated. Contribution includes product cost, packaging, courier, RTO, fees and ad tax.'] };
  }
  if (key === 'creatives') {
    const perf = (await creativePerformance(tx, o.brandId, r)).filter((p) => p.ad.spend > 0).sort((a, b) => b.ad.spend - a.ad.spend);
    const fat = new Map((await creativeFatigue(tx, o.brandId, o.today)).map((f) => [f.creative.id, f.status]));
    return { ...base, status: 'Complete',
      columns: [{ label: 'Code', kind: 'text' }, { label: 'Creative', kind: 'text' }, { label: 'Format', kind: 'text' }, { label: 'Spend', kind: 'money' }, { label: 'CTR', kind: 'text' }, { label: 'Hook rate', kind: 'text' },
        { label: 'Orders', kind: 'number' }, { label: 'CPA', kind: 'money' }, { label: 'Contribution after ads', kind: 'money' }, { label: 'Fatigue', kind: 'text' }],
      rows: perf.map((p) => ({ cells: [p.creative.code, p.creative.name, p.creative.format, p.ad.spend, pct(p.ratios.ctr, 2), pct(p.ratios.hookRate, 0), p.orders, p.orders ? Math.round(p.ad.spend / p.orders) : null, p.contributionAfterAds, fat.get(p.creative.id) ?? ''] })),
      summary: [{ label: 'Creatives with spend', value: perf.length, kind: 'number' }], notes: [...demoNote, 'Creative-level orders need ad IDs in order attribution; otherwise contribution is blank.'] };
  }
  if (key === 'experiments') {
    const ex = await tx`select code, title, kind, status, result, primary_metric, start_on::text, end_on::text, learning, decision from growth.experiments where brand_id = ${o.brandId} order by created_at desc`;
    return { ...base, periodLabel: 'All experiments', status: 'Complete',
      columns: [{ label: 'Code', kind: 'text' }, { label: 'Experiment', kind: 'text' }, { label: 'Type', kind: 'text' }, { label: 'Status', kind: 'text' }, { label: 'Result', kind: 'text' }, { label: 'Metric', kind: 'text' }, { label: 'Dates', kind: 'text' }, { label: 'Decision', kind: 'text' }],
      rows: ex.map((e) => ({ cells: [e.code, e.title, e.kind, e.status, e.result ?? '', e.primary_metric, `${e.start_on ?? ''} to ${e.end_on ?? ''}`, e.decision ?? ''] })),
      summary: [{ label: 'Experiments', value: ex.length, kind: 'number' }], notes: demoNote };
  }
  const al = await openAlerts(tx, o.brandId);
  return { ...base, periodLabel: `As of ${o.today}`, status: 'Current',
    columns: [{ label: 'Severity', kind: 'text' }, { label: 'Alert', kind: 'text' }, { label: 'Owner', kind: 'text' }, { label: 'Recommendation', kind: 'text' }, { label: 'First seen', kind: 'text' }],
    rows: al.map((a) => ({ cells: [a.severity, a.title, a.owner ?? '', a.recommendation ?? '', new Date(a.first_seen).toISOString().slice(0, 10)] })), summary: [{ label: 'Open alerts', value: al.length, kind: 'number' }], notes: demoNote };
}

/** Plain-language briefing built from figures only. Each sentence states its numbers. */
export function briefingLines(cur: PeriodSummary, prev: PeriodSummary | null, intel: Awaited<ReturnType<typeof campaignIntelligence>>, alerts: { severity: string; title: string }[], currency: string): string[] {
  const m = (v: number | null) => (v === null ? 'n/a' : formatMinor(v, currency));
  const out: string[] = [];
  out.push(`Net revenue ${m(cur.netRevenue)}${prev ? ` (${chg(pctChange(cur.netRevenue, prev.netRevenue))})` : ''} from ${cur.orders} orders; ad spend ${m(cur.adSpend)}${prev ? ` (${chg(pctChange(cur.adSpend, prev.adSpend))})` : ''}; MER ${ratio(cur.mer) || 'n/a'}.`);
  out.push(`Contribution after marketing ${m(cur.contributionAfterMarketing)}${prev ? ` (${chg(pctChange(cur.contributionAfterMarketing, prev.contributionAfterMarketing))})` : ''}. ${cur.rtoRate !== null ? `RTO ${pct(cur.rtoRate, 0)} of resolved orders.` : ''}`.trim());
  const losers = intel.filter((c) => c.cls === 'unprofitable');
  if (losers.length) out.push(`Unprofitable after ads: ${losers.map((c) => `${c.c.name} (${m(c.eff.contributionAfterAds)})`).join(', ')}.`);
  const scale = intel.filter((c) => c.cls === 'scaling_opportunity');
  if (scale.length) out.push(`Potential scaling tests: ${scale.map((c) => c.c.name).join(', ')}. Check readiness first.`);
  const risk = intel.filter((c) => c.cls === 'at_risk');
  if (risk.length) out.push(`At risk: ${risk.map((c) => `${c.c.name} (${c.reasons[0] ?? ''})`).join('; ')}.`);
  const crit = alerts.filter((a) => a.severity === 'critical');
  if (crit.length) out.push(`${crit.length} critical alert(s): ${crit.slice(0, 3).map((a) => a.title).join('; ')}${crit.length > 3 ? '; ...' : ''}.`);
  if (cur.costMissingOrders) out.push(`${cur.costMissingOrders} orders have no product cost, so profit is provisional.`);
  return out;
}

/** Data for the Briefing page: today's priorities, from alerts and readiness. */
export async function dailyBriefing(tx: Tx, brandId: string, today: string, currency: string) {
  const w = comparisonWindows(today);
  const cc = await commandCenter(tx, brandId, w.yesterday, today);
  const before = (await commandCenter(tx, brandId, { from: addDaysIso(today, -8), to: addDaysIso(today, -2) }, today)).cur;
  const intel = await campaignIntelligence(tx, brandId, { from: addDaysIso(today, -29), to: today }, today);
  const alerts = await openAlerts(tx, brandId);
  const health = await growthHealth(tx, brandId, today);
  const shj = await readinessFor(tx, brandId, today, { sku: null, scale: 1.5 });
  return { yesterday: cc.cur, weekBefore: before, lines: briefingLines(cc.cur, null, intel, alerts.map((a) => ({ severity: a.severity as string, title: a.title as string })), currency), alerts, health, readiness: shj, intel };
}

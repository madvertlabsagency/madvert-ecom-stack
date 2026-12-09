/**
 * Marketing alerts. Every rule is deterministic, has a minimum-data guard, a configurable threshold
 * (growth.settings.alert_rules[rule] = { enabled, ...threshold }) and evidence. Alerts are deduplicated by
 * (brand, dedupe_key) while open, refreshed on each run, and resolved automatically when the condition clears.
 */
import type { Tx } from '@/core/db';
import { addDaysIso, attributionOverlap, comparisonWindows, daysBetween, pctChange, safeDiv } from './metrics';
import { campaignIntelligence, commandCenter, creativeFatigue } from './engine';

export interface AlertRuleDef { key: string; label: string; severity: 'info' | 'warning' | 'critical'; defaults: Record<string, number>; owner: string }
export const ALERT_RULES: AlertRuleDef[] = [
  { key: 'cpa_above_break_even', label: 'Campaign CPA above break-even CPA', severity: 'critical', defaults: { margin: 0 }, owner: 'Media buyer' },
  { key: 'negative_contribution', label: 'Campaign loses money after ads (contribution after ads below zero)', severity: 'critical', defaults: {}, owner: 'Media buyer' },
  { key: 'cpa_rising', label: 'CPA up week on week', severity: 'warning', defaults: { pct: 0.25 }, owner: 'Media buyer' },
  { key: 'ctr_falling', label: 'CTR down week on week', severity: 'warning', defaults: { pct: 0.2 }, owner: 'Creative strategist' },
  { key: 'cpm_rising', label: 'CPM up week on week', severity: 'info', defaults: { pct: 0.3 }, owner: 'Media buyer' },
  { key: 'cvr_falling', label: 'Click-to-order conversion down week on week', severity: 'warning', defaults: { pct: 0.2 }, owner: 'CRO' },
  { key: 'spend_spike', label: 'Spend up sharply week on week', severity: 'info', defaults: { pct: 0.5 }, owner: 'Media buyer' },
  { key: 'creative_fatigue', label: 'Creative fatigue confirmed', severity: 'warning', defaults: {}, owner: 'Creative strategist' },
  { key: 'creative_fatigue_potential', label: 'Possible creative fatigue', severity: 'info', defaults: {}, owner: 'Creative strategist' },
  { key: 'high_rto', label: 'Campaign RTO rate high', severity: 'warning', defaults: { rate: 0.25, minResolved: 20 }, owner: 'Operations' },
  { key: 'stock_short_for_ads', label: 'Advertised product may run out before replenishment', severity: 'critical', defaults: {}, owner: 'Supply' },
  { key: 'scaling_opportunity', label: 'Potential scaling opportunity', severity: 'info', defaults: {}, owner: 'Marketing manager' },
  { key: 'attribution_overlap', label: 'Platforms claim more purchases than the store recorded', severity: 'info', defaults: { ratio: 1.3, minOrders: 30 }, owner: 'Analyst' },
  { key: 'delivered_roas_below_break_even', label: 'Delivered ROAS below break-even ROAS', severity: 'warning', defaults: {}, owner: 'Marketing manager' },
  { key: 'budget_pacing', label: 'Month-to-date ad spend ahead of budget', severity: 'warning', defaults: { over: 0.1 }, owner: 'Marketing manager' },
  { key: 'revenue_behind_target', label: 'Month-to-date revenue behind target', severity: 'info', defaults: { under: 0.2 }, owner: 'Marketing manager' },
  { key: 'store_cvr_drop', label: 'Store conversion rate dropped', severity: 'warning', defaults: { pct: 0.2, minSessions: 1000 }, owner: 'CRO' },
  { key: 'sync_stale', label: 'Advertising data not refreshed', severity: 'warning', defaults: { hours: 6 }, owner: 'Admin' },
  { key: 'sync_error', label: 'Advertising account sync failing', severity: 'critical', defaults: {}, owner: 'Admin' },
  { key: 'tracking_failed', label: 'Tracking check failed', severity: 'critical', defaults: {}, owner: 'Analyst' },
  { key: 'tracking_unverified', label: 'Key tracking not verified', severity: 'info', defaults: {}, owner: 'Analyst' },
  { key: 'cost_missing', label: 'Orders without a product cost (profit is provisional)', severity: 'warning', defaults: {}, owner: 'Finance' },
  { key: 'unapproved_creative_spending', label: 'Spend on a creative that has not passed compliance review', severity: 'critical', defaults: {}, owner: 'Creative strategist' },
  { key: 'no_new_creatives', label: 'No new creative tested recently', severity: 'info', defaults: { days: 14 }, owner: 'Creative strategist' },
  { key: 'experiment_ready', label: 'Experiment has enough data to decide', severity: 'info', defaults: {}, owner: 'Marketing manager' },
  { key: 'stale_proposals', label: 'Change proposals waiting for a decision', severity: 'info', defaults: { days: 2 }, owner: 'Marketing manager' },
  { key: 'emergency_stop', label: 'Emergency stop is on', severity: 'warning', defaults: {}, owner: 'Admin' },
];

export interface AlertCandidate { rule: string; dedupe: string; severity: 'info' | 'warning' | 'critical'; title: string; entity?: string; href?: string; evidence: Record<string, unknown>; recommendation: string; owner: string }
const money = (m: number | null, cur: string) => (m === null ? 'n/a' : `${cur} ${Math.round(m / 100).toLocaleString('en-US')}`);
const pct = (x: number | null) => (x === null ? 'n/a' : `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`);

/** Computes the alerts that are true now. Pure apart from reads. */
export async function evaluateAlerts(tx: Tx, brandId: string, today: string): Promise<AlertCandidate[]> {
  const [s] = await tx`select * from growth.settings where brand_id = ${brandId}`;
  if (!s) return [];
  const cfg = (s.alert_rules ?? {}) as Record<string, Record<string, number | boolean>>;
  const on = (k: string) => cfg[k]?.enabled !== false;
  const th = (k: string, n: string) => Number(cfg[k]?.[n] ?? ALERT_RULES.find((r) => r.key === k)!.defaults[n]);
  const def = (k: string) => ALERT_RULES.find((r) => r.key === k)!;
  const cur = s.currency as string;
  const out: AlertCandidate[] = [];
  const add = (k: string, x: Omit<AlertCandidate, 'rule' | 'severity' | 'owner'> & { severity?: AlertCandidate['severity'] }) => { if (on(k)) out.push({ rule: k, severity: x.severity ?? def(k).severity, owner: def(k).owner, ...x }); };

  const period = { from: addDaysIso(today, -29), to: today };
  const intel = await campaignIntelligence(tx, brandId, period, today);
  for (const c of intel) {
    const href = `/marketing/campaigns/${c.c.id}`;
    const enough = c.cls !== 'insufficient_data';
    if (enough && c.cpa !== null && c.beCpa !== null && c.cpa > c.beCpa * (1 + th('cpa_above_break_even', 'margin')))
      add('cpa_above_break_even', { dedupe: `cpa_be:${c.c.id}`, title: `${c.c.name}: CPA ${money(c.cpa, cur)} is above break-even ${money(c.beCpa, cur)}`, entity: c.c.name, href,
        evidence: { cpa: c.cpa, breakEvenCpa: c.beCpa, orders: c.attributedOrders, spend: c.ad.spend, window: period }, recommendation: 'Reduce budget or fix the offer/landing page before spending more. See campaign recommendations.' });
    if (enough && c.eff.contributionAfterAds < 0 && !c.costMissing)
      add('negative_contribution', { dedupe: `neg:${c.c.id}`, title: `${c.c.name} lost ${money(-c.eff.contributionAfterAds, cur)} after ads in 30 days`, entity: c.c.name, href,
        evidence: { contributionAfterAds: c.eff.contributionAfterAds, platformRoas: c.ratios.roas, deliveredRoas: c.eff.deliveredRoas, rtoRate: c.orders.rtoRate }, recommendation: 'Check RTO, discounts and product cost; platform ROAS alone does not show this.' });
    const t = c.trends;
    if (enough && t.cpa !== null && t.cpa > th('cpa_rising', 'pct')) add('cpa_rising', { dedupe: `cpa_up:${c.c.id}`, title: `${c.c.name}: CPA ${pct(t.cpa)} vs the previous 7 days`, entity: c.c.name, href, evidence: { trend: t }, recommendation: 'Look at CTR, CPM and conversion trends to find the cause before changing budget.' });
    if (enough && t.ctr !== null && t.ctr < -th('ctr_falling', 'pct')) add('ctr_falling', { dedupe: `ctr_down:${c.c.id}`, title: `${c.c.name}: CTR ${pct(t.ctr)} vs the previous 7 days`, entity: c.c.name, href, evidence: { trend: t }, recommendation: 'Check creative fatigue and refresh hooks.' });
    if (enough && t.cpm !== null && t.cpm > th('cpm_rising', 'pct')) add('cpm_rising', { dedupe: `cpm_up:${c.c.id}`, title: `${c.c.name}: CPM ${pct(t.cpm)} vs the previous 7 days`, entity: c.c.name, href, evidence: { trend: t }, recommendation: 'Auction cost rose; check audience saturation and seasonality.' });
    if (enough && t.cvr !== null && t.cvr < -th('cvr_falling', 'pct')) add('cvr_falling', { dedupe: `cvr_down:${c.c.id}`, title: `${c.c.name}: click-to-order rate ${pct(t.cvr)}`, entity: c.c.name, href, evidence: { trend: t }, recommendation: 'Check the landing page, stock status and checkout.' });
    if (t.spend !== null && t.spend > th('spend_spike', 'pct') && c.ad.spend > Number(s.min_spend_minor)) add('spend_spike', { dedupe: `spend_up:${c.c.id}`, title: `${c.c.name}: spend ${pct(t.spend)} week on week`, entity: c.c.name, href, evidence: { trend: t }, recommendation: 'Confirm the increase was intended and CPA is holding.' });
    const resolved = c.orders.deliveredOrders + c.orders.rtoOrders;
    if (c.orders.rtoRate !== null && resolved >= th('high_rto', 'minResolved') && c.orders.rtoRate > th('high_rto', 'rate'))
      add('high_rto', { dedupe: `rto:${c.c.id}`, title: `${c.c.name}: ${Math.round(c.orders.rtoRate * 100)}% of resolved orders returned`, entity: c.c.name, href, evidence: { rtoRate: c.orders.rtoRate, resolved }, recommendation: 'Review targeting, COD verification and the courier; RTO costs are counted in contribution.' });
    if (c.stock?.status && c.ad.spend > 0 && (c.cls === 'at_risk' || ['stockout', 'critical'].includes(c.stock.status)))
      add('stock_short_for_ads', { dedupe: `stock:${c.c.id}`, title: `${c.c.name}: ${c.c.product_sku} stock covers ${c.stock.cover === null ? 'n/a' : Math.floor(c.stock.cover) + ' days'}${c.stock.nextArrival ? `, next arrival ${c.stock.nextArrival}` : ''}`, entity: c.c.name, href: '/supply/planning',
        evidence: { stock: c.stock }, recommendation: 'Do not scale this campaign until Supply confirms replenishment; consider shifting budget to products with stock.' });
    if (c.cls === 'scaling_opportunity') add('scaling_opportunity', { dedupe: `scale:${c.c.id}`, title: `${c.c.name} qualifies for a scaling test`, entity: c.c.name, href: `/marketing/simulator?campaign=${c.c.id}`, evidence: { cpa: c.cpa, beCpa: c.beCpa, reasons: c.reasons }, recommendation: 'Run the scaling simulator and readiness check, then propose a gradual budget change for approval.' });
  }

  const fat = await creativeFatigue(tx, brandId, today);
  for (const f of fat) {
    if (f.status === 'confirmed') add('creative_fatigue', { dedupe: `fatigue:${f.creative.id}`, title: `${f.creative.code} ${f.creative.name}: fatigue confirmed`, entity: f.creative.code, href: `/marketing/creatives/${f.creative.id}`, evidence: { signals: f.evidence }, recommendation: 'Brief a new variation of the same angle; reduce spend on this creative.' });
    else if (f.status === 'potential') add('creative_fatigue_potential', { dedupe: `fatigue_p:${f.creative.id}`, title: `${f.creative.code} ${f.creative.name}: early fatigue signals`, entity: f.creative.code, href: `/marketing/creatives/${f.creative.id}`, evidence: { signals: f.evidence }, recommendation: 'Watch for another week; prepare a replacement.' });
  }

  const cc = await commandCenter(tx, brandId, period, today);
  const ov = attributionOverlap(cc.cur.orders, cc.cur.channels.map((c) => ({ source: c.channel, purchases: c.platformPurchases })));
  if (ov.ratio !== null && cc.cur.orders >= th('attribution_overlap', 'minOrders') && ov.ratio > th('attribution_overlap', 'ratio'))
    add('attribution_overlap', { dedupe: 'overlap', title: `Ad platforms claim ${Math.round(ov.claimed)} purchases for ${ov.storeOrders} store orders (${ov.ratio.toFixed(2)}x)`, href: '/marketing/attribution', evidence: ov as never, recommendation: 'Use store and delivered figures for decisions; platform numbers overlap.' });
  if (cc.breakEven?.beRoas && cc.cur.deliveredRoas !== null && cc.cur.adSpend > 0 && cc.cur.deliveredRoas < cc.breakEven.beRoas)
    add('delivered_roas_below_break_even', { dedupe: 'droas', title: `Delivered ROAS ${cc.cur.deliveredRoas.toFixed(2)} is below break-even ${cc.breakEven.beRoas.toFixed(2)}`, href: '/marketing', evidence: { deliveredRoas: cc.cur.deliveredRoas, breakEvenRoas: cc.breakEven.beRoas }, recommendation: 'Overall paid acquisition is not covering product, logistics and RTO costs.' });
  const w = comparisonWindows(today);
  const dom = daysBetween(w.month.from, today) + 1, dim = daysBetween(w.month.from, addDaysIso(addDaysIso(w.month.from, 32).slice(0, 8) + '01', -1)) + 1;
  if (cc.targets.budget && cc.compare.mtd.adSpend > cc.targets.budget * (dom / dim) * (1 + th('budget_pacing', 'over')))
    add('budget_pacing', { dedupe: `budget:${w.month.from}`, title: `Ad spend ${money(cc.compare.mtd.adSpend, cur)} is ahead of the ${money(cc.targets.budget, cur)} monthly budget pace`, href: '/marketing/budget', evidence: { mtd: cc.compare.mtd.adSpend, budget: cc.targets.budget, dayOfMonth: dom }, recommendation: 'Review budgets or update the monthly budget.' });
  if (cc.targets.revenue && dom >= 7 && cc.compare.mtd.netRevenue < cc.targets.revenue * (dom / dim) * (1 - th('revenue_behind_target', 'under')))
    add('revenue_behind_target', { dedupe: `rev:${w.month.from}`, title: `Revenue ${money(cc.compare.mtd.netRevenue, cur)} is behind the monthly target pace`, href: '/marketing', evidence: { mtd: cc.compare.mtd.netRevenue, target: cc.targets.revenue }, recommendation: 'See the growth plan for levers that do not lower contribution.' });
  const [fn] = await tx`select sum(sessions) filter (where day between ${w.last7.from} and ${w.last7.to})::float8 as s1, sum(purchases) filter (where day between ${w.last7.from} and ${w.last7.to})::float8 as p1,
      sum(sessions) filter (where day between ${w.prev7.from} and ${w.prev7.to})::float8 as s0, sum(purchases) filter (where day between ${w.prev7.from} and ${w.prev7.to})::float8 as p0
    from growth.funnel_daily where brand_id = ${brandId} and dimension = 'all' and source in ('shopify', 'demo_shopify')`;
  const cvrChange = pctChange(safeDiv(Number(fn?.p1 ?? 0), Number(fn?.s1 ?? 0)), safeDiv(Number(fn?.p0 ?? 0), Number(fn?.s0 ?? 0)));
  if (cvrChange !== null && Number(fn?.s1 ?? 0) >= th('store_cvr_drop', 'minSessions') && cvrChange < -th('store_cvr_drop', 'pct'))
    add('store_cvr_drop', { dedupe: 'store_cvr', title: `Store conversion rate ${pct(cvrChange)} vs the previous 7 days`, href: '/marketing/funnel', evidence: { change: cvrChange }, recommendation: 'Check site speed, stock-outs, checkout and payment options.' });

  const accounts = await tx`select id, name, provider, status, last_synced_at, last_error from growth.ad_accounts where brand_id = ${brandId}`;
  for (const a of accounts) {
    if (a.status === 'error') add('sync_error', { dedupe: `sync_err:${a.id}`, title: `${a.name}: sync failing`, href: '/marketing/integrations', evidence: { error: a.last_error }, recommendation: 'Open Integrations to see the error and reconnect.' });
    if (a.status === 'connected' && (!a.last_synced_at || Date.now() - new Date(a.last_synced_at).getTime() > th('sync_stale', 'hours') * 3_600_000))
      add('sync_stale', { dedupe: `stale:${a.id}`, title: `${a.name}: last refreshed ${a.last_synced_at ? new Date(a.last_synced_at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'never'}`, href: '/marketing/integrations', evidence: { lastSyncedAt: a.last_synced_at }, recommendation: 'Figures may be out of date; run a sync.' });
  }
  const checks = await tx`select key, status from growth.tracking_checks where brand_id = ${brandId}`;
  for (const c of checks) if (c.status === 'failed') add('tracking_failed', { dedupe: `track:${c.key}`, title: `Tracking check failed: ${c.key}`, href: '/marketing/tracking', evidence: { key: c.key }, recommendation: 'Fix tracking before trusting platform figures for this source.' });
  const unverified = checks.filter((c) => ['meta_pixel', 'meta_capi', 'ga4_purchase', 'purchase_dedup'].includes(c.key as string) && c.status === 'not_checked').map((c) => c.key);
  if (unverified.length) add('tracking_unverified', { dedupe: 'track_unverified', title: `${unverified.length} key tracking check(s) not verified`, href: '/marketing/tracking', evidence: { keys: unverified }, recommendation: 'Run through the tracking checklist.' });
  if (cc.cur.costMissingOrders > 0) add('cost_missing', { dedupe: 'cost_missing', title: `${cc.cur.costMissingOrders} orders have no product cost; profit figures are provisional`, href: '/profit/products', evidence: { orders: cc.cur.costMissingOrders }, recommendation: 'Add product costs in Madvert Profit.' });
  const [un] = await tx`select string_agg(distinct c.code, ', ') as codes, count(distinct c.id)::int as n from growth.creatives c join growth.ads a on a.creative_id = c.id join growth.insights_daily i on i.entity_id = a.id and i.level = 'ad'
    where c.brand_id = ${brandId} and c.approval_status <> 'approved' and i.day >= ${addDaysIso(today, -7)} and i.spend_minor > 0`;
  if (un?.n) add('unapproved_creative_spending', { dedupe: 'unapproved_spend', title: `Ads are spending on ${un.n} creative(s) without compliance approval: ${un.codes}`, href: '/marketing/creatives?status=in_review', evidence: { codes: un.codes }, recommendation: 'Review claims now; pause in Ads Manager if a claim is not allowed.' });
  const [nc] = await tx`select max(published_on)::text as last from growth.creatives where brand_id = ${brandId}`;
  if (cc.cur.adSpend > 0 && (!nc?.last || daysBetween(nc.last, today) > th('no_new_creatives', 'days')))
    add('no_new_creatives', { dedupe: 'no_new_creatives', title: `No new creative published in ${nc?.last ? daysBetween(nc.last, today) : 'n/a'} days`, href: '/marketing/production', evidence: { last: nc?.last ?? null }, recommendation: 'Keep a weekly testing cadence to stay ahead of fatigue.' });
  const ready = await tx`select e.id, e.code, e.title from growth.experiments e where e.brand_id = ${brandId} and e.status = 'running'
    and not exists (select 1 from growth.experiment_variants v where v.experiment_id = e.id and v.conversions < e.min_conversions_per_variant) and exists (select 1 from growth.experiment_variants v where v.experiment_id = e.id)`;
  for (const e of ready) add('experiment_ready', { dedupe: `exp:${e.id}`, title: `${e.code} ${e.title}: every variant has reached the minimum conversions`, href: `/marketing/experiments/${e.id}`, evidence: {}, recommendation: 'Evaluate and record the decision and learning.' });
  const [sp] = await tx`select count(*)::int as n from growth.change_proposals where brand_id = ${brandId} and status = 'pending' and created_at < now() - make_interval(days => ${th('stale_proposals', 'days')})`;
  if (sp?.n) add('stale_proposals', { dedupe: 'stale_proposals', title: `${sp.n} change proposal(s) waiting for a decision`, href: '/marketing/approvals', evidence: { n: sp.n }, recommendation: 'Approve or reject; nothing is applied without a decision.' });
  if (s.emergency_stop) add('emergency_stop', { dedupe: 'estop', title: 'Emergency stop is on: spend increases cannot be approved', href: '/marketing/settings', evidence: {}, recommendation: 'Turn it off in Settings when the issue is resolved.' });
  return out;
}

/** Writes the current alerts: insert new, refresh open ones, resolve the ones whose condition cleared. */
export async function runAlerts(tx: Tx, brandId: string, today: string) {
  const list = await evaluateAlerts(tx, brandId, today);
  for (const a of list) {
    await tx`insert into growth.alerts (brand_id, rule, dedupe_key, severity, title, entity_label, href, evidence, recommendation, owner)
      values (${brandId}, ${a.rule}, ${a.dedupe}, ${a.severity}, ${a.title}, ${a.entity ?? null}, ${a.href ?? null}, ${tx.json(a.evidence as never)}, ${a.recommendation}, ${a.owner})
      on conflict (brand_id, dedupe_key) where status <> 'resolved' do update set title = excluded.title, severity = excluded.severity, evidence = excluded.evidence, recommendation = excluded.recommendation, last_seen = now()`;
  }
  const keys = list.map((a) => a.dedupe);
  const res = await tx`update growth.alerts set status = 'resolved', resolved_at = now() where brand_id = ${brandId} and status <> 'resolved' and not (dedupe_key = any(${keys}))`;
  return { active: list.length, resolved: res.count };
}

export async function openAlerts(tx: Tx, brandId: string) {
  return tx`select id, rule, severity, title, entity_label, href, evidence, recommendation, owner, status, first_seen, last_seen from growth.alerts
    where brand_id = ${brandId} and status <> 'resolved' order by case severity when 'critical' then 0 when 'warning' then 1 else 2 end, first_seen desc`;
}

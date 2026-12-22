/**
 * Research alerts. Deterministic rules over research data; each alert carries its evidence and a next action, and is
 * deduplicated while open (research_alerts_open_uq). Alerts that no longer apply are resolved automatically.
 */
import type { Tx } from '@/core/db';
import { addDaysIso } from '@/modules/growth/metrics';
import { themeLabel } from './text';

export interface ResearchAlert { rule: string; dedupe: string; severity: 'info' | 'warning' | 'critical'; title: string; href: string; evidence: Record<string, unknown>; recommendation: string }
export const ALERT_RULES: { key: string; label: string }[] = [
  { key: 'strong_opportunity', label: 'New high-potential product opportunity' },
  { key: 'price_change', label: 'Significant competitor price change (≥ 10%)' },
  { key: 'competitor_launch', label: 'Competitor product launch' },
  { key: 'competitor_offer', label: 'New competitor offer or discount' },
  { key: 'emerging_complaint', label: 'Emerging customer complaint theme' },
  { key: 'improvement_pending', label: 'Product improvement waiting for a decision' },
  { key: 'missing_evidence', label: 'Validation stage without the evidence it needs' },
  { key: 'dev_overdue', label: 'Product development project past its due date' },
  { key: 'compliance_review', label: 'Evidence waiting for compliance review' },
  { key: 'launch_review', label: 'Product ready for launch review' },
  { key: 'satisfaction_decline', label: 'Declining customer satisfaction for one of our products' },
  { key: 'stale_research', label: 'Research older than the brand’s freshness limit' },
];

export async function evaluateAlerts(tx: Tx, brandId: string, today: string): Promise<ResearchAlert[]> {
  const out: ResearchAlert[] = [];
  const since30 = addDaysIso(today, -30), since60 = addDaysIso(today, -60), since14 = addDaysIso(today, -14);
  const [st] = await tx`select stale_after_days from research.settings where brand_id = ${brandId}`;

  for (const o of await tx`select id, code, name, score from research.opportunities where brand_id = ${brandId} and verdict = 'strong' and stage not in ('approved', 'rejected')`)
    out.push({ rule: 'strong_opportunity', dedupe: `strong:${o.id}`, severity: 'info', title: `${o.code} ${o.name} scores ${Number(o.score)}/100 (strong)`, href: `/research/opportunities/${o.id}`,
      evidence: { score: Number(o.score) }, recommendation: 'Review the evidence and move it into validation. A strong score is a reason to validate, not a forecast of sales.' });

  for (const p of await tx`select o.id, o.competitor_id, c.name as competitor, cp.name as product, o.old_value, o.new_value, o.observed_at::date::text as on, o.source_url, o.currency
      from research.observations o join research.competitors c on c.id = o.competitor_id join research.competitor_products cp on cp.id = o.product_id
     where o.brand_id = ${brandId} and o.kind = 'price' and o.old_value is not null and o.observed_at >= ${since14}::date`) {
    const a = Number(p.old_value), b = Number(p.new_value);
    if (!a || !Number.isFinite(b) || Math.abs(b - a) / a < 0.1) continue;
    out.push({ rule: 'price_change', dedupe: `price:${p.id}`, severity: 'warning', title: `${p.competitor}: ${p.product} ${b < a ? 'down' : 'up'} ${Math.round((Math.abs(b - a) / a) * 100)}%`, href: `/research/competitors/${p.competitor_id}`,
      evidence: { from: a, to: b, currency: p.currency, observedOn: p.on, source: p.source_url }, recommendation: 'Check whether it is a temporary promotion before reacting. Compare against our break-even price in the feasibility model.' });
  }
  for (const l of await tx`select o.id, o.competitor_id, c.name as competitor, o.new_value, o.kind, o.summary, o.observed_at::date::text as on, o.source_url from research.observations o join research.competitors c on c.id = o.competitor_id
     where o.brand_id = ${brandId} and o.kind in ('launch', 'offer', 'discount') and o.new_value is not null and o.observed_at >= ${since14}::date and c.watchlist`)
    out.push({ rule: l.kind === 'launch' ? 'competitor_launch' : 'competitor_offer', dedupe: `${l.kind}:${l.id}`, severity: 'info', title: `${l.competitor}: ${l.summary}`, href: `/research/competitors/${l.competitor_id}`,
      evidence: { observedOn: l.on, value: l.new_value, source: l.source_url }, recommendation: l.kind === 'launch' ? 'Add it to the competitor product list and check whether it overlaps our pipeline.' : 'Note the offer mechanics in the offer monitor; do not match discounts without checking contribution.' });

  // Emerging complaints: a negative theme in our own feedback at least 3 times in 30 days and at least double the 30 days before.
  const themes = await tx`select t as theme, count(*) filter (where observed_on >= ${since30}::date)::int as cur, count(*) filter (where observed_on < ${since30}::date and observed_on >= ${since60}::date)::int as prev
      from research.review_observations, unnest(themes) t where brand_id = ${brandId} and scope = 'internal' and sentiment = 'negative' and observed_on >= ${since60}::date group by 1`;
  for (const t of themes) if (t.cur >= 3 && t.cur >= 2 * Math.max(1, t.prev))
    out.push({ rule: 'emerging_complaint', dedupe: `complaint:${t.theme}`, severity: 'warning', title: `Complaints about ${themeLabel(t.theme).toLowerCase()} rising: ${t.cur} in 30 days (previous 30: ${t.prev})`, href: `/research/voc?theme=${t.theme}`,
      evidence: { current30: t.cur, previous30: t.prev }, recommendation: 'Read the observations and, if the pattern holds, create an improvement hypothesis. It is not yet a confirmed defect.' });

  // Declining satisfaction: average rating of our own products down ≥ 0.5 vs the previous 30 days, with at least 5 ratings in each window.
  for (const s of await tx`select product_sku, avg(rating) filter (where observed_on >= ${since30}::date) as cur, count(rating) filter (where observed_on >= ${since30}::date)::int as nc,
      avg(rating) filter (where observed_on < ${since30}::date) as prev, count(rating) filter (where observed_on < ${since30}::date)::int as np
      from research.review_observations where brand_id = ${brandId} and scope = 'internal' and product_sku is not null and observed_on >= ${since60}::date group by 1`)
    if (s.nc >= 5 && s.np >= 5 && Number(s.prev) - Number(s.cur) >= 0.5)
      out.push({ rule: 'satisfaction_decline', dedupe: `satisfaction:${s.product_sku}`, severity: 'warning', title: `${s.product_sku}: average rating ${Number(s.cur).toFixed(1)} vs ${Number(s.prev).toFixed(1)} the previous 30 days`, href: `/research/voc?sku=${s.product_sku}`,
        evidence: { current: Number(s.cur), previous: Number(s.prev), ratings: [s.nc, s.np] }, recommendation: 'Look at the themes behind the low ratings before drawing conclusions; the sample is small.' });

  for (const m of await tx`select id, code, title from research.improvements where brand_id = ${brandId} and status = 'proposed'`)
    out.push({ rule: 'improvement_pending', dedupe: `improvement:${m.id}`, severity: 'info', title: `${m.code} ${m.title} waits for a decision`, href: '/research/development#improvements', evidence: {}, recommendation: 'Approve it to send an investigation request to Supply, or close it.' });

  for (const o of await tx`select id, code, name, stage from research.opportunities o where brand_id = ${brandId} and stage in ('competitor_analysis', 'unit_economics', 'supplier_validation', 'samples', 'customer_testing', 'compliance_review')
      and not exists (select 1 from research.evidence e where e.opportunity_id = o.id and e.category = 'demand' and e.review_status <> 'rejected')`)
    out.push({ rule: 'missing_evidence', dedupe: `missing:${o.id}`, severity: 'warning', title: `${o.code} ${o.name} is in ${String(o.stage).replace(/_/g, ' ')} without demand evidence`, href: `/research/opportunities/${o.id}`, evidence: { stage: o.stage }, recommendation: 'Add demand evidence or move it back to demand validation.' });

  for (const p of await tx`select id, code, title, due_on::text as due from research.dev_projects where brand_id = ${brandId} and due_on < ${today}::date and stage not in ('launched', 'cancelled')`)
    out.push({ rule: 'dev_overdue', dedupe: `overdue:${p.id}`, severity: 'warning', title: `${p.code} ${p.title} was due ${p.due}`, href: '/research/development', evidence: { due: p.due }, recommendation: 'Update the stage or the due date with the reason for the delay.' });

  const [pend] = await tx`select count(*)::int n from research.evidence where brand_id = ${brandId} and review_status = 'pending'`;
  if (pend!.n) out.push({ rule: 'compliance_review', dedupe: 'compliance:pending', severity: 'info', title: `${pend!.n} evidence record(s) wait for compliance review`, href: '/research/evidence?review=pending', evidence: { count: pend!.n }, recommendation: 'A qualified reviewer approves or rejects them. Nothing is used in marketing before that.' });

  for (const o of await tx`select id, code, name from research.opportunities where brand_id = ${brandId} and stage = 'compliance_review' and compliance_signed_at is not null`)
    out.push({ rule: 'launch_review', dedupe: `launch:${o.id}`, severity: 'info', title: `${o.code} ${o.name} has compliance sign-off and is ready for the approval decision`, href: `/research/opportunities/${o.id}`, evidence: {}, recommendation: 'Review the validation report and approve or reject.' });

  for (const o of await tx`select id, code, name, researched_on::text as on from research.opportunities where brand_id = ${brandId} and stage not in ('approved', 'rejected') and researched_on < ${today}::date - ${st?.stale_after_days ?? 180}::int`)
    out.push({ rule: 'stale_research', dedupe: `stale:${o.id}`, severity: 'info', title: `${o.code} ${o.name}: research dated ${o.on} may be outdated`, href: `/research/opportunities/${o.id}`, evidence: { researchedOn: o.on }, recommendation: 'Refresh the demand and competition evidence before deciding.' });
  return out;
}

export async function runAlerts(tx: Tx, brandId: string, today: string) {
  const found = await evaluateAlerts(tx, brandId, today);
  for (const a of found)
    await tx`insert into research.alerts (brand_id, rule, dedupe_key, severity, title, href, evidence, recommendation) values (${brandId}, ${a.rule}, ${a.dedupe}, ${a.severity}, ${a.title}, ${a.href}, ${tx.json(a.evidence as never)}, ${a.recommendation})
      on conflict (brand_id, dedupe_key) where status <> 'resolved' do update set last_seen = now(), title = excluded.title, evidence = excluded.evidence`;
  const keys = found.map((a) => a.dedupe);
  await tx`update research.alerts set status = 'resolved', resolved_at = now() where brand_id = ${brandId} and status <> 'resolved' and not (dedupe_key = any(${keys}::text[]))`;
  await tx`update research.schedules set last_run_at = now(), last_result = ${`${found.length} alert(s)`} where brand_id = ${brandId} and job = 'alerts'`;
  return found.length;
}

const CADENCE_DAYS = { daily: 1, weekly: 7, monthly: 28 } as const;
/** A scheduled job is due when its cadence is on and it has not run within the cadence (an hour of slack for cron jitter). */
export const isDue = (cadence: string, last: Date | null, now = Date.now()) =>
  cadence in CADENCE_DAYS && (!last || now - last.getTime() >= CADENCE_DAYS[cadence as keyof typeof CADENCE_DAYS] * 864e5 - 36e5);

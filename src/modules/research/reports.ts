/**
 * Research reports and exports. Same ReportDoc model as Madvert Profit and Growth, so PDF, Excel and CSV agree. Every
 * report states its sources, dates, assumptions and limitations, and demo workspaces are labelled FICTIONAL on every page.
 */
import type { Tx } from '@/core/db';
import type { ReportDoc, Row } from '@/modules/profit/report-docs';
import { formatMinor } from '@/modules/profit/money';
import { COMPONENTS, VERDICT_LABEL, explainScore, type ScoreResult, type Verdict } from './scoring';
import { SCENARIO_NOTE } from './feasibility';
import { VALIDATION_QUESTIONS } from './operations';
import { themeFrequency, themeLabel } from './text';

export const RESEARCH_REPORTS = {
  opportunities: 'Product Opportunities', validation: 'Product Validation Report', competitors: 'Competitor Audit', pricing: 'Competitor Pricing History', ads: 'Advertisement Research',
  voc: 'Voice of Customer Report', avatars: 'Customer Avatars', markets: 'Market Entry Comparison', suppliers: 'Supplier Research', development: 'Product Development Pipeline', evidence: 'Evidence Repository', tasks: 'Research Tasks',
} as const;
export type ResearchReportKey = keyof typeof RESEARCH_REPORTS;
interface Args { brandId: string; brandName: string; currency: string; today: string; id?: string | null; finance: boolean }

const LIMITS = 'Research findings summarise the evidence recorded at the dates shown. Scores and feasibility figures are estimates built from labelled assumptions, not forecasts or results.';
const m = (v: unknown, cur: string, show: boolean) => (v === null || v === undefined ? '' : show ? formatMinor(Number(v), cur) : '•••');
const lbl = (s: unknown) => (s ? String(s).replace(/_/g, ' ') : '');

export async function buildResearchReport(tx: Tx, key: ResearchReportKey, a: Args): Promise<ReportDoc> {
  const [b] = await tx`select is_demo from core.brands where id = ${a.brandId}`;
  const demo = Boolean(b?.is_demo);
  const doc: ReportDoc = { key, title: RESEARCH_REPORTS[key], brand: a.brandName, periodLabel: `As of ${a.today}`, currency: a.currency, generatedAt: new Date().toISOString(),
    status: demo ? 'FICTIONAL DEMO DATA — not market research' : 'Research working document', columns: [], rows: [], summary: [], notes: [LIMITS] };
  const cols = (...l: string[]) => l.map((label) => ({ label, kind: 'text' as const }));
  const B = a.brandId;
  switch (key) {
    case 'opportunities': {
      const r = await tx`select code, name, category, stage, verdict, score, coverage, confidence, origin, target_markets, expected_price_minor, expected_landed_cost_minor, researched_on::text as on, shortlisted from research.opportunities where brand_id = ${B} order by score desc nulls last`;
      doc.columns = cols('Code', 'Opportunity', 'Category', 'Stage', 'Verdict', 'Score', 'Coverage', 'Confidence', 'Markets', 'Expected price', 'Expected landed cost', 'Researched', 'Shortlisted');
      doc.rows = r.map((x) => ({ cells: [x.code, x.name, x.category, lbl(x.stage), VERDICT_LABEL[x.verdict as Verdict] ?? '', x.score === null ? '' : String(x.score), x.coverage === null ? '' : `${Math.round(Number(x.coverage) * 100)}%`, x.confidence, (x.target_markets as string[]).join(' '), m(x.expected_price_minor, a.currency, a.finance), m(x.expected_landed_cost_minor, a.currency, a.finance), x.on, x.shortlisted ? 'yes' : ''] }));
      doc.summary = [{ label: 'Opportunities', value: r.length, kind: 'number' }, { label: 'Shortlisted', value: r.filter((x) => x.shortlisted).length, kind: 'number' }];
      break;
    }
    case 'validation': {
      if (!a.id) throw new Error('Choose an opportunity');
      const [o] = await tx`select * from research.opportunities where id = ${a.id} and brand_id = ${B}`;
      if (!o) throw new Error('Opportunity not found');
      const [run] = await tx`select * from research.score_runs where opportunity_id = ${a.id} order by computed_at desc, id desc limit 1`;
      const feas = await tx`select scenario, results, assumptions from research.feasibility where opportunity_id = ${a.id} order by case scenario when 'conservative' then 1 when 'base' then 2 else 3 end`;
      const ev = await tx`select category, kind, title, url, source_name, observed_on::text as on, reliability, review_status, evidence_level from research.evidence where opportunity_id = ${a.id} order by category, observed_on`;
      const sup = await tx`select name, kind, status from research.supplier_candidates where opportunity_id = ${a.id}`;
      const mk = await tx`select mk.name, ma.score from research.market_assessments ma join research.markets mk on mk.id = ma.market_id where ma.opportunity_id = ${a.id} order by ma.score desc nulls last`;
      doc.title = `Product Validation Report — ${o.code} ${o.name}`;
      doc.columns = cols('Section', 'Item', 'Detail');
      const rows: Row[] = [];
      const h = (t: string) => rows.push({ cells: [t, null, null], style: 'heading' });
      const r = (s: string, i: string, d: unknown) => rows.push({ cells: [s, i, d === null || d === undefined ? '' : String(d)] });
      h('Summary'); r('Stage', 'Current stage', lbl(o.stage)); r('Verdict', VERDICT_LABEL[o.verdict as Verdict] ?? '—', `Score ${o.score ?? '—'}/100, ${Math.round(Number(o.coverage ?? 0) * 100)}% of weighted criteria rated`);
      r('Problem', 'Customer problem', o.customer_problem); r('Product', 'Format', o.product_format); r('Markets', 'Target markets', (o.target_markets as string[]).join(', '));
      if (o.decision_note) r('Decision', lbl(o.stage), o.decision_note);
      if (o.compliance_signed_at) r('Compliance', 'Signed off', `${new Date(o.compliance_signed_at).toISOString().slice(0, 10)}: ${o.compliance_note}`);
      h('Score components');
      for (const c of (run?.components ?? []) as ScoreResult['components']) r('Score', c.label, c.value === null ? 'not rated' : `${c.value}/5 × weight ${c.weight} (${c.source})`);
      if (run) for (const line of explainScore({ score: run.score, verdict: run.verdict, coverage: Number(run.coverage), gates: run.gates, components: run.components })) r('Score', 'Explanation', line);
      h('Validation questions');
      const v = (o.validation ?? {}) as Record<string, { status: string; answer: string }>;
      for (const [k, q] of VALIDATION_QUESTIONS) r('Validation', q, v[k] ? `${v[k].status}: ${v[k].answer}` : 'unanswered');
      h('Financial feasibility (estimates)');
      for (const f of feas) {
        const x = f.results;
        r('Feasibility', `${f.scenario}`, a.finance ? `Contribution/order ${m(x.contributionPerOrderMinor, a.currency, true)}; contribution margin ${x.contributionMarginBp === null ? '—' : (x.contributionMarginBp / 100).toFixed(1) + '%'}; break-even CPA ${m(x.breakEvenCpaMinor, a.currency, true)}; break-even orders ${x.breakEvenOrders ?? 'n/a'}; inventory ${m(x.inventoryInvestmentMinor, a.currency, true)}; working capital ${m(x.workingCapitalMinor, a.currency, true)}` : 'Hidden: needs the finance permission');
      }
      if (feas.length) r('Feasibility', 'Assumptions', `${feas.find((f) => f.scenario === 'base')?.assumptions ?? ''} ${SCENARIO_NOTE}`);
      h('Evidence and sources');
      for (const e of ev) r(`Evidence: ${e.category}`, e.title, [e.url, e.source_name, e.on, lbl(e.reliability), e.review_status !== 'not_required' ? `review ${e.review_status}` : null, e.evidence_level ? `${e.evidence_level}-level` : null].filter(Boolean).join(' · '));
      h('Suppliers and markets');
      for (const s of sup) r('Supplier candidate', s.name, `${lbl(s.kind)} · ${lbl(s.status)}`);
      for (const x of mk) r('Market', x.name, x.score === null ? '—' : `${x.score}/100`);
      doc.rows = rows;
      doc.notes.push('Ingredient-level scientific evidence says nothing about our finished product. No AI certified safety, formulation or regulatory compliance; sign-offs shown are by named people.');
      break;
    }
    case 'competitors': {
      const r = await tx`select name, kind, website, country, markets, categories, positioning, price_range, shipping_terms, return_policy, trust_signals, strengths, weaknesses, third_party_estimates, watchlist, last_researched_on::text as on from research.competitors where brand_id = ${B} order by name`;
      doc.columns = cols('Competitor', 'Type', 'Website', 'Country', 'Markets', 'Categories', 'Positioning', 'Price range', 'Shipping', 'Returns', 'Trust signals', 'Strengths', 'Weaknesses', 'Third-party estimates', 'Watchlist', 'Last researched');
      doc.rows = r.map((x) => ({ cells: [x.name, x.kind, x.website, x.country, (x.markets as string[]).join(' '), (x.categories as string[]).join(', '), x.positioning, x.price_range, x.shipping_terms, x.return_policy, x.trust_signals, x.strengths, x.weaknesses, x.third_party_estimates ? `ESTIMATE: ${x.third_party_estimates}` : '', x.watchlist ? 'yes' : '', x.on] }));
      doc.notes.push('Competitor revenue, ad spend, sales volume, profitability and conversion rates are not known and are not estimated here unless a labelled third-party estimate is shown.');
      break;
    }
    case 'pricing': {
      const r = await tx`select c.name as competitor, p.name as product, o.kind, o.old_value, o.new_value, o.currency, o.observed_at::date::text as on, o.source_url, o.source from research.observations o join research.competitors c on c.id = o.competitor_id left join research.competitor_products p on p.id = o.product_id
        where o.brand_id = ${B} and o.kind in ('price', 'discount', 'offer', 'availability', 'launch') order by o.observed_at desc limit 2000`;
      doc.columns = cols('Observed', 'Competitor', 'Product', 'Change', 'From', 'To', 'Currency', 'Source', 'Collected by');
      const money = (k: string, v: unknown) => (['price', 'discount'].includes(k) && v !== null && /^\d+$/.test(String(v)) ? formatMinor(Number(v), a.currency, { symbol: false }) : v);
      doc.rows = r.map((x) => ({ cells: [x.on, x.competitor, x.product, x.kind, money(x.kind, x.old_value) as string, money(x.kind, x.new_value) as string, x.currency, x.source_url, x.source] }));
      break;
    }
    case 'ads': {
      const r = await tx`select code, advertiser, product, platform, format, hook, angle, offer, cta, landing_url, ad_url, first_seen::text as f, last_seen::text as l, public_status, patterns from research.ad_records where brand_id = ${B} order by last_seen desc nulls last`;
      doc.columns = cols('Code', 'Advertiser', 'Product', 'Platform', 'Format', 'Hook', 'Angle', 'Offer', 'CTA', 'Landing page', 'Ad link', 'First seen', 'Last seen', 'Public status', 'Patterns');
      doc.rows = r.map((x) => ({ cells: [x.code, x.advertiser, x.product, x.platform, x.format, x.hook, x.angle, x.offer, x.cta, x.landing_url, x.ad_url, x.f, x.l, x.public_status, (x.patterns as string[]).join(', ')] }));
      doc.notes.push('How long an ad has run is not evidence that it is profitable. Competitor ROAS and spend are unknown.');
      break;
    }
    case 'voc': {
      const r = await tx`select id, scope, text, themes, sentiment, rating, source_kind, observed_on::text as on from research.review_observations where brand_id = ${B} order by observed_on desc limit 5000`;
      for (const scope of ['internal', 'competitor', 'market']) {
        const set = r.filter((x) => x.scope === scope); if (!set.length) continue;
        const f = themeFrequency(set.map((x) => ({ id: x.id, text: x.text, themes: x.themes, sentiment: x.sentiment, scope: x.scope })));
        doc.rows.push({ cells: [`${scope === 'internal' ? 'Our customers' : scope === 'competitor' ? 'Competitor customers' : 'Market'} (${f.n})`, null, null, null, f.caveat], style: 'heading' });
        for (const t of f.themes) doc.rows.push({ cells: [t.label, t.count, `${Math.round(t.share * 100)}%`, t.negative, t.examples.map((e) => `“${e.text}”`).join(' | ')] });
      }
      doc.columns = [{ label: 'Theme', kind: 'text' }, { label: 'Mentions', kind: 'number' }, { label: 'Share', kind: 'text' }, { label: 'Negative', kind: 'number' }, { label: 'Representative evidence (verbatim, masked)', kind: 'text' }];
      doc.notes.push('Quotes are verbatim from the recorded observations with personal data masked; none are invented. A small set of reviews does not represent the whole market.');
      break;
    }
    case 'avatars': {
      const r = await tx`select name, market, status, segment, problems, desired_outcomes, motivations, objections, awareness_stage, price_sensitivity, positioning, value_proposition, evidence_note from research.avatars where brand_id = ${B} order by status, name`;
      doc.columns = cols('Avatar', 'Market', 'Status', 'Segment', 'Problems', 'Desired outcomes', 'Motivations', 'Objections', 'Awareness', 'Price sensitivity', 'Positioning', 'Value proposition', 'Evidence');
      doc.rows = r.map((x) => ({ cells: [x.name, x.market, x.status === 'hypothesis' ? 'HYPOTHESIS' : x.status, x.segment, x.problems, x.desired_outcomes, x.motivations, x.objections, lbl(x.awareness_stage), x.price_sensitivity, x.positioning, x.value_proposition, x.evidence_note] }));
      break;
    }
    case 'markets': {
      const r = await tx`select o.code, o.name as opp, mk.name as market, ma.score, ma.ratings, ma.notes, mk.sources, mk.last_reviewed_on::text as on from research.market_assessments ma join research.markets mk on mk.id = ma.market_id join research.opportunities o on o.id = ma.opportunity_id where ma.brand_id = ${B} order by o.code, ma.score desc nulls last`;
      doc.columns = cols('Opportunity', 'Market', 'Score', 'Ratings', 'Notes', 'Market sources', 'Market reviewed');
      doc.rows = r.map((x) => ({ cells: [`${x.code} ${x.opp}`, x.market, x.score === null ? '' : String(x.score), Object.entries(x.ratings as Record<string, number>).map(([k, v]) => `${lbl(k)} ${v}`).join('; '), x.notes, x.sources, x.on] }));
      doc.notes.push('No market-size or growth-rate figures are shown unless sourced. Regulations change: check official sources before acting.');
      break;
    }
    case 'suppliers': {
      const r = await tx`select name, kind, country, city, website, capabilities, moq_note, lead_time_note, certifications_claimed, source_urls, status, verification_note, transferred_at::date::text as t from research.supplier_candidates where brand_id = ${B} order by status, name`;
      doc.columns = cols('Candidate', 'Type', 'Country', 'City', 'Website', 'Capabilities', 'MOQ', 'Lead time (sourced)', 'Certifications claimed', 'Sources', 'Status', 'Verification', 'Transferred to Supply');
      doc.rows = r.map((x) => ({ cells: [x.name, lbl(x.kind), x.country, x.city, x.website, x.capabilities, x.moq_note, x.lead_time_note, x.certifications_claimed ? `CLAIMED: ${x.certifications_claimed}` : '', (x.source_urls as string[]).join(' '), lbl(x.status), x.verification_note, x.t] }));
      break;
    }
    case 'development': {
      const r = await tx`select d.code, d.title, d.stage, d.owner, d.due_on::text as due, d.checklist, o.code as opp from research.dev_projects d left join research.opportunities o on o.id = d.opportunity_id where d.brand_id = ${B} order by d.code`;
      doc.columns = cols('Code', 'Project', 'Opportunity', 'Stage', 'Owner', 'Due', 'Checklist done');
      doc.rows = r.map((x) => ({ cells: [x.code, x.title, x.opp, lbl(x.stage), x.owner, x.due, Object.entries(x.checklist as Record<string, boolean>).filter(([, v]) => v).map(([k]) => k).join(', ')] }));
      break;
    }
    case 'evidence': {
      const r = await tx`select e.category, e.kind, e.title, e.url, e.source_name, e.observed_on::text as on, e.published_on::text as pub, e.reliability, e.review_status, e.study_type, e.population, e.ingredient, e.limitations, e.relevance, e.evidence_level, e.version, o.code from research.evidence e left join research.opportunities o on o.id = e.opportunity_id where e.brand_id = ${B} order by e.category, e.observed_on desc`;
      doc.columns = cols('Opportunity', 'Category', 'Kind', 'Title', 'URL', 'Source', 'Observed', 'Published', 'Reliability', 'Review', 'Study type', 'Population', 'Ingredient', 'Limitations', 'Relevance', 'Level', 'Version');
      doc.rows = r.map((x) => ({ cells: [x.code, x.category, lbl(x.kind), x.title, x.url, x.source_name, x.on, x.pub, lbl(x.reliability), lbl(x.review_status), x.study_type, x.population, x.ingredient, x.limitations, x.relevance, x.evidence_level, x.version] }));
      break;
    }
    case 'tasks': {
      const r = await tx`select code, agent, objective, status, provider, steps, tokens_used, token_budget, searches_used, search_budget, cost_usd_micros, created_at::date::text as on from research.tasks where brand_id = ${B} order by created_at desc`;
      doc.columns = cols('Code', 'Agent', 'Objective', 'Status', 'Provider', 'Steps', 'Tokens (used / budget)', 'Searches (used / budget)', 'Cost (USD)', 'Created');
      doc.rows = r.map((x) => ({ cells: [x.code, lbl(x.agent), x.objective, lbl(x.status), x.provider, x.steps, `${x.tokens_used} / ${x.token_budget}`, `${x.searches_used} / ${x.search_budget}`, (Number(x.cost_usd_micros) / 1e6).toFixed(4), x.on] }));
      break;
    }
  }
  return doc;
}
export const componentLabel = (k: string) => COMPONENTS.find((c) => c.key === k)?.label ?? themeLabel(k);

/**
 * Madvert Research write operations. Every function takes a transaction opened by researchAction (capability already
 * checked) and validates its input with Zod. Research never writes another department's tables directly: it calls their
 * own service functions (Supply createSupplier, Growth createBrief / createResearch) or leaves a research.handoffs row.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import type { Ctx } from './access';
import { COMPONENTS, evidenceBand, marginBand, resolveWeights, scoreMarket, scoreOpportunity, supplierBand, type ComponentKey } from './scoring';
import { deriveScenario, feasibility, SCENARIO_NOTE, type FeasibilityInputs } from './feasibility';
import { claimFlags, domainOf, likelyDuplicates, maskPii, nameKey, safeUrl, sentimentFrom, tagThemes, textHash } from './text';

const opt = (n: number) => z.string().trim().max(n).optional().nullable().transform((v) => (v ? v : null));
const req = (n: number) => z.string().trim().min(1).max(n);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const blank = (v: unknown) => (v === '' || v === undefined ? null : v);
const optDate = z.preprocess(blank, date.nullable()).optional().transform((v) => v ?? null);
const optMinor = z.preprocess(blank, z.coerce.number().int().min(0).max(1e13).nullable()).optional().transform((v) => v ?? null);
const level = z.preprocess(blank, z.enum(['low', 'medium', 'high']).nullable()).optional().transform((v) => v ?? null);
const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/);
const countries = z.array(country).max(20).default([]);
const sku = z.string().trim().max(80).optional().nullable().transform((v) => (v ? v.toUpperCase() : null));
const url = z.string().trim().max(1000).optional().nullable().transform((v, c) => { if (!v) return null; const u = safeUrl(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`); if (!u) { c.addIssue({ code: 'custom', message: 'Enter a full http(s) link' }); return z.NEVER; } return u; });
const uuid = z.string().uuid();
const optUuid = z.preprocess(blank, uuid.nullable()).optional().transform((v) => v ?? null);
const nextCode = async (tx: Tx, brandId: string, key: string, prefix: string) => ((await tx`select research.next_code(${brandId}, ${key}, ${prefix}) as c`)[0]!.c as string);
const log = (tx: Tx, ctx: Ctx, action: string, entityType: string, entityId: string, details: Record<string, unknown> = {}) =>
  audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, actorKind: ctx.userId ? 'user' : 'system', action: `research.${action}`, entityType, entityId, details });
async function isDemo(tx: Tx, brandId: string) { const [b] = await tx`select is_demo from core.brands where id = ${brandId}`; return Boolean(b?.is_demo); }
async function one(tx: Tx, table: string, id: string, brandId: string) {
  const [r] = await tx.unsafe(`select * from research.${table} where id = $1 and brand_id = $2`, [id, brandId]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (!r) throw new Error('Record not found'); return r as Record<string, any>;
}

// ---------------------------------------------------------------------------
// Setup and settings
// ---------------------------------------------------------------------------
export async function initializeResearch(tx: Tx, brandId: string, opts: { isDemo?: boolean; currency?: string } = {}) {
  await tx`insert into research.settings (brand_id, is_demo, currency) values (${brandId}, ${opts.isDemo ?? false}, ${opts.currency ?? 'PKR'}) on conflict do nothing`;
  const { SOURCES } = await import('./sources');
  for (const s of SOURCES) await tx`insert into research.source_status (brand_id, source_key, status) values (${brandId}, ${s.key}, ${s.mode}) on conflict do nothing`;
  for (const [job, cadence] of [['alerts', 'daily'], ['watchlist_snapshots', 'off'], ['competitor_digest', 'weekly'], ['stale_research', 'monthly'], ['portfolio_review', 'monthly']] as const)
    await tx`insert into research.schedules (brand_id, job, cadence) values (${brandId}, ${job}, ${cadence}) on conflict do nothing`;
  for (const [c, n, cur] of [['PK', 'Pakistan', 'PKR'], ['AE', 'United Arab Emirates', 'AED'], ['SA', 'Saudi Arabia', 'SAR'], ['US', 'United States', 'USD'], ['GB', 'United Kingdom', 'GBP']] as const)
    await tx`insert into research.markets (brand_id, country, name, currency) values (${brandId}, ${c}, ${n}, ${cur}) on conflict do nothing`;
}

export const SettingsSchema = z.object({
  scoringProfile: z.enum(['dtc_wellness', 'private_label', 'marketplace', 'export_market']), weights: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  aiEnabled: z.boolean(), aiBudgetCents: optMinor, agentProvider: z.enum(['none', 'anthropic_api', 'managed_agents']),
  maxTaskTokens: z.coerce.number().int().min(1000).max(5000000), maxTaskSearches: z.coerce.number().int().min(0).max(500), maxTaskMinutes: z.coerce.number().int().min(1).max(240),
  staleAfterDays: z.coerce.number().int().min(7).max(1825),
  schedules: z.record(z.string(), z.enum(['off', 'daily', 'weekly', 'monthly'])).default({}),
});
export async function updateSettings(tx: Tx, ctx: Ctx, input: z.input<typeof SettingsSchema>) {
  const d = SettingsSchema.parse(input);
  const base = resolveWeights(d.scoringProfile);
  const resolved = resolveWeights(d.scoringProfile, d.weights);
  const overrides = Object.fromEntries(Object.entries(resolved).filter(([k, v]) => base[k as ComponentKey] !== v));
  await tx`update research.settings set scoring_profile = ${d.scoringProfile}, scoring_weights = ${tx.json(overrides as never)}, ai_enabled = ${d.aiEnabled}, ai_monthly_budget_cents = ${d.aiBudgetCents},
    agent_provider = ${d.agentProvider}, max_task_tokens = ${d.maxTaskTokens}, max_task_searches = ${d.maxTaskSearches}, max_task_minutes = ${d.maxTaskMinutes}, stale_after_days = ${d.staleAfterDays} where brand_id = ${ctx.brandId}`;
  for (const [job, cadence] of Object.entries(d.schedules)) await tx`update research.schedules set cadence = ${cadence} where brand_id = ${ctx.brandId} and job = ${job}`;
  await log(tx, ctx, 'settings.updated', 'settings', ctx.brandId, { profile: d.scoringProfile, overrides });
}

// ---------------------------------------------------------------------------
// Opportunities
// ---------------------------------------------------------------------------
export const ORIGINS = ['manual', 'ai_research', 'competitor', 'customer_request', 'trend', 'complementary', 'repeat_purchase', 'bundle', 'private_label', 'international', 'improvement'] as const;
export const OpportunitySchema = z.object({
  name: z.string().trim().min(2).max(160), category: opt(80), description: opt(4000), origin: z.enum(ORIGINS).default('manual'),
  customerProblem: opt(2000), targetCustomer: opt(600), targetMarkets: countries, productFormat: opt(120), indicativePrices: opt(600),
  expectedLandedCost: optMinor, expectedPrice: optMinor, repeatPotential: level, regulatoryComplexity: level, shelfLifeNotes: opt(600), shippingComplexity: level,
  qualityRisks: opt(1000), differentiation: opt(2000), demandSummary: opt(2000), competitionSummary: opt(2000), confidence: z.enum(['low', 'medium', 'high']).default('low'),
  researchedOn: optDate, productSku: sku, allowSimilar: z.boolean().default(false), isFictional: z.boolean().default(false),
});
export type OpportunityInput = z.input<typeof OpportunitySchema>;

export async function createOpportunity(tx: Tx, ctx: Ctx, input: OpportunityInput): Promise<string> {
  const d = OpportunitySchema.parse(input);
  const key = nameKey(d.name);
  const existing = await tx<{ id: string; code: string; name: string }[]>`select id, code, name from research.opportunities where brand_id = ${ctx.brandId}`;
  const exact = existing.find((e) => nameKey(e.name) === key);
  if (exact) throw new Error(`Duplicate: ${exact.code} "${exact.name}" already exists.`);
  const similar = likelyDuplicates(d.name, existing);
  if (similar.length && !d.allowSimilar) throw new Error(`Possible duplicate of ${similar.map((s) => `${s.code} "${s.name}"`).join(', ')}. Tick "this is a different product" to add it anyway.`);
  const code = await nextCode(tx, ctx.brandId, 'opportunity', 'OP');
  const [p] = d.productSku ? await tx`select id from profit.products where brand_id = ${ctx.brandId} and upper(sku) = ${d.productSku}` : [];
  const [i] = d.productSku ? await tx`select id from supply.items where brand_id = ${ctx.brandId} and sku = ${d.productSku}` : [];
  const [r] = await tx`insert into research.opportunities (brand_id, code, name, name_key, category, description, origin, customer_problem, target_customer, target_markets, product_format, indicative_prices,
      expected_landed_cost_minor, expected_price_minor, repeat_potential, regulatory_complexity, shelf_life_notes, shipping_complexity, quality_risks, differentiation, demand_summary, competition_summary,
      confidence, researched_on, product_sku, profit_product_id, supply_item_id, is_fictional, created_by)
    values (${ctx.brandId}, ${code}, ${d.name}, ${key}, ${d.category}, ${d.description}, ${d.origin}, ${d.customerProblem}, ${d.targetCustomer}, ${d.targetMarkets}, ${d.productFormat}, ${d.indicativePrices},
      ${d.expectedLandedCost}, ${d.expectedPrice}, ${d.repeatPotential}, ${d.regulatoryComplexity}, ${d.shelfLifeNotes}, ${d.shippingComplexity}, ${d.qualityRisks}, ${d.differentiation}, ${d.demandSummary}, ${d.competitionSummary},
      ${d.confidence}, ${d.researchedOn ?? ctx.today}, ${d.productSku}, ${p?.id ?? null}, ${i?.id ?? null}, ${d.isFictional}, ${ctx.userId}) returning id`;
  await tx`insert into research.stage_events (brand_id, opportunity_id, to_stage, user_id) values (${ctx.brandId}, ${r!.id}, 'idea', ${ctx.userId})`;
  await log(tx, ctx, 'opportunity.created', 'opportunity', r!.id, { code, name: d.name, origin: d.origin });
  await recomputeScore(tx, ctx, r!.id);
  return r!.id as string;
}

export async function updateOpportunity(tx: Tx, ctx: Ctx, id: string, input: OpportunityInput) {
  const d = OpportunitySchema.parse(input);
  const o = await one(tx, 'opportunities', id, ctx.brandId);
  const key = nameKey(d.name);
  const [clash] = await tx`select code from research.opportunities where brand_id = ${ctx.brandId} and name_key = ${key} and id <> ${id}`;
  if (clash) throw new Error(`Duplicate: ${clash.code} already uses this name.`);
  await tx`update research.opportunities set name = ${d.name}, name_key = ${key}, category = ${d.category}, description = ${d.description}, origin = ${d.origin}, customer_problem = ${d.customerProblem},
    target_customer = ${d.targetCustomer}, target_markets = ${d.targetMarkets}, product_format = ${d.productFormat}, indicative_prices = ${d.indicativePrices}, expected_landed_cost_minor = ${d.expectedLandedCost},
    expected_price_minor = ${d.expectedPrice}, repeat_potential = ${d.repeatPotential}, regulatory_complexity = ${d.regulatoryComplexity}, shelf_life_notes = ${d.shelfLifeNotes}, shipping_complexity = ${d.shippingComplexity},
    quality_risks = ${d.qualityRisks}, differentiation = ${d.differentiation}, demand_summary = ${d.demandSummary}, competition_summary = ${d.competitionSummary}, confidence = ${d.confidence},
    researched_on = ${d.researchedOn ?? o.researched_on}, product_sku = ${d.productSku} where id = ${id}`;
  await log(tx, ctx, 'opportunity.updated', 'opportunity', id);
}

export const RatingsSchema = z.record(z.string(), z.object({ value: z.preprocess(blank, z.coerce.number().min(0).max(5).nullable()), note: opt(600) }));
export async function rateOpportunity(tx: Tx, ctx: Ctx, id: string, input: z.input<typeof RatingsSchema>) {
  const d = RatingsSchema.parse(input);
  await one(tx, 'opportunities', id, ctx.brandId);
  const keys = new Set(COMPONENTS.filter((c) => !c.derived || c.key !== 'evidence_completeness').map((c) => c.key as string));
  const clean = Object.fromEntries(Object.entries(d).filter(([k, v]) => keys.has(k) && v.value !== null).map(([k, v]) => [k, { value: Math.round(Number(v.value) * 2) / 2, note: v.note }]));
  await tx`update research.opportunities set ratings = ${tx.json(clean as never)} where id = ${id}`;
  await log(tx, ctx, 'opportunity.rated', 'opportunity', id, { components: Object.keys(clean) });
  return recomputeScore(tx, ctx, id);
}

/** Recomputes the deterministic score from ratings, evidence, supplier candidates and the base feasibility scenario. */
export async function recomputeScore(tx: Tx, ctx: Ctx, id: string) {
  const o = await one(tx, 'opportunities', id, ctx.brandId);
  const [s] = await tx`select scoring_profile, scoring_weights from research.settings where brand_id = ${ctx.brandId}`;
  const weights = resolveWeights(s?.scoring_profile ?? 'dtc_wellness', s?.scoring_weights ?? {});
  const ev = await tx`select category from research.evidence where opportunity_id = ${id} and review_status <> 'rejected'`;
  const sup = await tx`select status from research.supplier_candidates where opportunity_id = ${id}`;
  const [base] = await tx`select results from research.feasibility where opportunity_id = ${id} and scenario = 'base'`;
  const cmBp = base?.results?.contributionMarginBp;
  const ratings = Object.fromEntries(Object.entries((o.ratings ?? {}) as Record<string, { value: number }>).map(([k, v]) => [k, v?.value ?? null]));
  const r = scoreOpportunity({
    ratings,
    derived: { evidence_completeness: evidenceBand(ev.map((e) => e.category as string)), margin_potential: cmBp === undefined || cmBp === null ? null : marginBand(cmBp / 10000), supplier_availability: supplierBand(sup.map((x) => x.status as string)) },
    evidenceCount: ev.length, rejected: o.stage === 'rejected',
  }, weights);
  await tx`insert into research.score_runs (brand_id, opportunity_id, score, verdict, coverage, profile, weights, components, gates, computed_by)
    values (${ctx.brandId}, ${id}, ${r.score}, ${r.verdict}, ${r.coverage}, ${s?.scoring_profile ?? 'dtc_wellness'}, ${tx.json(weights as never)}, ${tx.json(r.components as never)}, ${r.gates}, ${ctx.userId})`;
  await tx`update research.opportunities set score = ${r.score}, verdict = ${r.verdict}, coverage = ${r.coverage}, scored_at = now() where id = ${id}`;
  return r;
}
export async function rescoreAll(tx: Tx, ctx: Ctx) {
  for (const o of await tx`select id from research.opportunities where brand_id = ${ctx.brandId}`) await recomputeScore(tx, ctx, o.id);
}

export async function setShortlist(tx: Tx, ctx: Ctx, id: string, on: boolean) {
  await one(tx, 'opportunities', id, ctx.brandId);
  await tx`update research.opportunities set shortlisted = ${on} where id = ${id}`;
  await log(tx, ctx, on ? 'opportunity.shortlisted' : 'opportunity.unshortlisted', 'opportunity', id);
}

export const STAGES = ['idea', 'initial_research', 'demand_validation', 'competitor_analysis', 'unit_economics', 'supplier_validation', 'samples', 'customer_testing', 'compliance_review', 'approved'] as const;
export type Stage = (typeof STAGES)[number] | 'rejected';
/** What must be true before an opportunity may LEAVE a stage (moving forward one step). */
export async function stageGaps(tx: Tx, brandId: string, id: string, from: Stage): Promise<string[]> {
  const o = await one(tx, 'opportunities', id, brandId);
  const ev = (await tx`select category, review_status from research.evidence where opportunity_id = ${id}`) as unknown as { category: string; review_status: string }[];
  const has = (c: string) => ev.some((e) => e.category === c && e.review_status !== 'rejected');
  const gaps: string[] = [];
  if (from === 'idea' && !o.customer_problem) gaps.push('Describe the customer problem.');
  if (from === 'initial_research' && !o.category) gaps.push('Set a category.');
  if (from === 'demand_validation' && !has('demand')) gaps.push('Add at least one demand evidence record (trend export, keyword data, marketplace listing, survey).');
  if (from === 'competitor_analysis' && !has('competition')) gaps.push('Add competition evidence (competitor listings, prices, positioning).');
  if (from === 'unit_economics') { const [f] = await tx`select 1 from research.feasibility where opportunity_id = ${id} and scenario = 'base'`; if (!f) gaps.push('Save a base feasibility scenario.'); }
  if (from === 'supplier_validation') { const [c] = await tx`select count(*)::int n from research.supplier_candidates where opportunity_id = ${id} and status <> 'rejected'`; if (!c!.n) gaps.push('Link at least one supplier candidate.'); }
  if (from === 'customer_testing' && !has('customer')) gaps.push('Add customer evidence from testing (survey, sample feedback).');
  if (from === 'compliance_review') {
    if (!o.compliance_signed_at) gaps.push('A compliance reviewer must sign off the compliance review.');
    if (ev.some((e) => e.review_status === 'pending')) gaps.push('Some evidence still waits for review.');
    if (o.verdict === 'insufficient_evidence') gaps.push('The score still says insufficient evidence.');
  }
  return gaps;
}
export async function moveStage(tx: Tx, ctx: Ctx, input: { id: string; to: Stage; note?: string | null }) {
  const o = await one(tx, 'opportunities', input.id, ctx.brandId);
  const from = o.stage as Stage;
  if (input.to === from) return;
  if (input.to === 'rejected') { if (!input.note?.trim()) throw new Error('Give a reason for rejecting.'); }
  else if (from === 'rejected') { if (input.to !== 'idea') throw new Error('A rejected opportunity can only be reopened as an idea.'); }
  else {
    const a = STAGES.indexOf(from as never), b = STAGES.indexOf(input.to as never);
    if (b < 0) throw new Error('Unknown stage');
    if (b > a + 1) throw new Error('Move one stage at a time so each gate is checked.');
    if (b === a + 1) { const gaps = await stageGaps(tx, ctx.brandId, input.id, from); if (gaps.length) throw new Error(`Not ready to leave ${from.replace(/_/g, ' ')}: ${gaps.join(' ')}`); }
    if (input.to === 'approved' && !ctx.userId) throw new Error('Only a person can approve a product.');
  }
  await tx`update research.opportunities set stage = ${input.to}, decided_by = case when ${input.to} in ('approved', 'rejected') then ${ctx.userId}::uuid else decided_by end,
    decided_at = case when ${input.to} in ('approved', 'rejected') then now() else decided_at end, decision_note = coalesce(${input.note ?? null}, decision_note) where id = ${input.id}`;
  await tx`insert into research.stage_events (brand_id, opportunity_id, from_stage, to_stage, note, user_id) values (${ctx.brandId}, ${input.id}, ${from}, ${input.to}, ${input.note ?? null}, ${ctx.userId})`;
  await log(tx, ctx, 'opportunity.stage', 'opportunity', input.id, { from, to: input.to });
  await recomputeScore(tx, ctx, input.id);
}
/** Qualified human sign-off for the compliance stage (needs the 'compliance' capability; never automated). */
export async function signCompliance(tx: Tx, ctx: Ctx, id: string, note: string) {
  if (!ctx.userId) throw new Error('Only a person can sign off compliance.');
  if (note.trim().length < 10) throw new Error('Describe what was reviewed (labels, claims, documents, market rules).');
  const o = await one(tx, 'opportunities', id, ctx.brandId);
  if (o.stage !== 'compliance_review') throw new Error('Sign-off happens in the compliance review stage.');
  await tx`update research.opportunities set compliance_signed_by = ${ctx.userId}, compliance_signed_at = now(), compliance_note = ${note.trim()} where id = ${id}`;
  await log(tx, ctx, 'opportunity.compliance_signed', 'opportunity', id);
}

export const VALIDATION_QUESTIONS: [string, string][] = [
  ['problem', 'Does a genuine customer problem exist?'], ['demand', 'Is there reliable evidence of demand?'], ['trend', 'Is the category growing, stable or declining?'],
  ['alternatives', 'What alternatives do customers use today?'], ['complaints', 'What do customers complain about with existing products?'], ['differentiate', 'Can we differentiate meaningfully?'],
  ['source', 'Can we source or manufacture it?'], ['landed', 'What will the landed cost be?'], ['price', 'What price can we reasonably test?'],
  ['profitable', 'Is it profitable after ads, returns, courier and taxes?'], ['repeat', 'Is repeat purchase likely?'], ['compliance', 'What compliance requirements apply?'],
  ['inventory', 'What inventory investment is required?'], ['mvb', 'What is the minimum viable launch budget?'], ['test', 'How can we test demand before committing capital?'],
];
export async function saveValidation(tx: Tx, ctx: Ctx, id: string, answers: Record<string, { status: string; answer: string }>) {
  await one(tx, 'opportunities', id, ctx.brandId);
  const keys = new Set(VALIDATION_QUESTIONS.map(([k]) => k));
  const clean = Object.fromEntries(Object.entries(answers).filter(([k]) => keys.has(k)).map(([k, v]) => [k, { status: ['yes', 'no', 'partial', 'unknown'].includes(v.status) ? v.status : 'unknown', answer: v.answer.trim().slice(0, 1500) }]));
  await tx`update research.opportunities set validation = ${tx.json(clean as never)} where id = ${id}`;
  await log(tx, ctx, 'opportunity.validation_saved', 'opportunity', id);
}

// ---------------------------------------------------------------------------
// Feasibility (integrates Profit costs, Supply quotes and Growth unit-economics defaults as labelled prefills)
// ---------------------------------------------------------------------------
const nn = z.coerce.number().int().min(0).max(1e13);
const bpS = z.coerce.number().int().min(0).max(10000);
export const FeasibilitySchema = z.object({
  priceMinor: nn, discountBp: bpS, taxBp: bpS, rawMaterialMinor: nn, manufacturingMinor: nn, packagingMinor: nn, inboundMinor: nn, courierMinor: nn, returnCostMinor: nn,
  rtoBp: bpS, paymentFeeBp: bpS, damageBp: bpS, cpaMinor: nn, fixedLaunchMinor: nn, moqUnits: z.coerce.number().int().min(0).max(10_000_000), monthlyOrders: z.coerce.number().int().min(0).max(10_000_000),
  cashCycleMonths: z.coerce.number().int().min(0).max(24),
});
export async function feasibilityDefaults(tx: Tx, brandId: string, oppId: string): Promise<{ inputs: Partial<FeasibilityInputs>; sources: Record<string, string> }> {
  const o = await one(tx, 'opportunities', oppId, brandId);
  const inputs: Partial<FeasibilityInputs> = {}; const sources: Record<string, string> = {};
  if (o.expected_price_minor) { inputs.priceMinor = Number(o.expected_price_minor); sources.priceMinor = 'Opportunity: expected selling price'; }
  if (o.expected_landed_cost_minor) { inputs.rawMaterialMinor = Number(o.expected_landed_cost_minor); sources.rawMaterialMinor = 'Opportunity: expected landed cost (not yet split)'; }
  if (o.profit_product_id) {
    const costs = await tx`select distinct on (component) component, amount_minor from profit.product_costs where product_id = ${o.profit_product_id} order by component, effective_from desc`.catch(() => []);
    const by = Object.fromEntries(costs.map((c) => [c.component as string, Number(c.amount_minor)]));
    if (Object.keys(by).length) {
      inputs.rawMaterialMinor = (by.raw_material ?? 0) + (by.other ?? 0); inputs.manufacturingMinor = by.processing ?? 0; inputs.packagingMinor = by.packaging ?? 0; inputs.inboundMinor = (by.freight_in ?? 0) + (by.duty ?? 0);
      for (const k of ['rawMaterialMinor', 'manufacturingMinor', 'packagingMinor', 'inboundMinor']) sources[k] = 'Madvert Profit: current product cost';
    }
  }
  const [g] = await tx`select default_courier_cost_minor, default_rto_cost_minor, payment_fee_bp, damage_rate_bp from growth.settings where brand_id = ${brandId}`.catch(() => []);
  if (g) {
    inputs.courierMinor = Number(g.default_courier_cost_minor); inputs.returnCostMinor = Number(g.default_rto_cost_minor); inputs.paymentFeeBp = g.payment_fee_bp; inputs.damageBp = g.damage_rate_bp;
    for (const k of ['courierMinor', 'returnCostMinor', 'paymentFeeBp', 'damageBp']) sources[k] = 'Madvert Growth: unit-economics settings';
  }
  return { inputs, sources };
}
export async function saveFeasibility(tx: Tx, ctx: Ctx, oppId: string, input: z.input<typeof FeasibilitySchema>, assumptions: string | null, sources: Record<string, string> = {}) {
  const base = FeasibilitySchema.parse(input);
  await one(tx, 'opportunities', oppId, ctx.brandId);
  const all: [string, FeasibilityInputs][] = [['base', base], ['conservative', deriveScenario(base, 'conservative')], ['optimistic', deriveScenario(base, 'optimistic')]];
  for (const [scenario, inputs] of all) {
    const results = feasibility(inputs);
    const note = scenario === 'base' ? assumptions : `${SCENARIO_NOTE}${assumptions ? ` Base assumptions: ${assumptions}` : ''}`;
    await tx`insert into research.feasibility (brand_id, opportunity_id, scenario, inputs, results, assumptions, sources, computed_by)
      values (${ctx.brandId}, ${oppId}, ${scenario}, ${tx.json(inputs as never)}, ${tx.json(results as never)}, ${note}, ${tx.json(sources as never)}, ${ctx.userId})
      on conflict (opportunity_id, scenario) do update set inputs = excluded.inputs, results = excluded.results, assumptions = excluded.assumptions, sources = excluded.sources, computed_at = now(), computed_by = excluded.computed_by`;
  }
  await log(tx, ctx, 'feasibility.saved', 'opportunity', oppId);
  await recomputeScore(tx, ctx, oppId);
}

// ---------------------------------------------------------------------------
// Evidence and compliance repository
// ---------------------------------------------------------------------------
export const EVIDENCE_CATEGORIES = ['demand', 'competition', 'customer', 'cost', 'supplier', 'market', 'scientific', 'regulatory', 'quality', 'claim', 'note'] as const;
export const EVIDENCE_KINDS = ['website', 'screenshot', 'photo', 'video', 'advertisement', 'document', 'note', 'study', 'regulation', 'certificate_of_analysis', 'lab_report', 'safety_document', 'label_requirement', 'claim_substantiation', 'dataset', 'survey'] as const;
const NEEDS_REVIEW = new Set(['scientific', 'regulatory', 'quality', 'claim']);
export const EvidenceSchema = z.object({
  opportunityId: optUuid, competitorId: optUuid, productSku: sku, category: z.enum(EVIDENCE_CATEGORIES), kind: z.enum(EVIDENCE_KINDS), title: z.string().trim().min(2).max(300), url,
  storagePath: opt(500), excerpt: opt(4000), sourceName: opt(200), observedOn: optDate, publishedOn: optDate,
  reliability: z.enum(['verified_fact', 'third_party_estimate', 'hypothesis', 'unverified']).default('unverified'),
  studyType: opt(120), population: opt(300), ingredient: opt(160), limitations: opt(2000), relevance: opt(1000),
  evidenceLevel: z.preprocess(blank, z.enum(['ingredient', 'finished_product', 'not_applicable']).nullable()).optional().transform((v) => v ?? null), market: z.preprocess(blank, country.nullable()).optional().transform((v) => v ?? null),
  isFictional: z.boolean().default(false),
});
export async function addEvidence(tx: Tx, ctx: Ctx, input: z.input<typeof EvidenceSchema>) {
  const d = EvidenceSchema.parse(input);
  if (d.category === 'scientific' && (!d.url || !d.studyType || !d.ingredient || !d.limitations || !d.evidenceLevel))
    throw new Error('A scientific reference needs a source URL, study type, ingredient studied, limitations and whether it is about the ingredient or our finished product.');
  if (d.reliability === 'verified_fact' && NEEDS_REVIEW.has(d.category)) throw new Error('Scientific, regulatory, quality and claim evidence starts unverified until a compliance reviewer approves it.');
  if (d.opportunityId) await one(tx, 'opportunities', d.opportunityId, ctx.brandId);
  if (d.competitorId) await one(tx, 'competitors', d.competitorId, ctx.brandId);
  const reviewStatus = NEEDS_REVIEW.has(d.category) ? 'pending' : 'not_required';
  const [prev] = d.url ? await tx`select id, version from research.evidence where brand_id = ${ctx.brandId} and url = ${d.url} and opportunity_id is not distinct from ${d.opportunityId} order by version desc limit 1` : [];
  const [r] = await tx`insert into research.evidence (brand_id, opportunity_id, competitor_id, product_sku, category, kind, title, url, storage_path, excerpt, source_name, observed_on, published_on, reliability,
      study_type, population, ingredient, limitations, relevance, evidence_level, market, review_status, version, supersedes, is_fictional, created_by)
    values (${ctx.brandId}, ${d.opportunityId}, ${d.competitorId}, ${d.productSku}, ${d.category}, ${d.kind}, ${d.title}, ${d.url}, ${d.storagePath}, ${d.excerpt}, ${d.sourceName}, ${d.observedOn ?? ctx.today}, ${d.publishedOn},
      ${d.reliability}, ${d.studyType}, ${d.population}, ${d.ingredient}, ${d.limitations}, ${d.relevance}, ${d.evidenceLevel}, ${d.market}, ${reviewStatus}, ${(prev?.version ?? 0) + 1}, ${prev?.id ?? null}, ${d.isFictional}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'evidence.added', 'evidence', r!.id, { category: d.category, kind: d.kind, version: (prev?.version ?? 0) + 1, claimFlags: claimFlags(`${d.title} ${d.excerpt ?? ''}`) });
  if (d.opportunityId) await recomputeScore(tx, ctx, d.opportunityId);
  return r!.id as string;
}
/** Qualified review (compliance capability). Approval records a person's judgement; it is never automated. */
export async function reviewEvidence(tx: Tx, ctx: Ctx, input: { id: string; decision: 'approved' | 'rejected'; note: string }) {
  if (!ctx.userId) throw new Error('Only a person can review evidence.');
  if (input.note.trim().length < 5) throw new Error('Add a review note.');
  const e = await one(tx, 'evidence', input.id, ctx.brandId);
  if (e.review_status === 'not_required') throw new Error('This evidence does not need a compliance review.');
  await tx`update research.evidence set review_status = ${input.decision}, reviewed_by = ${ctx.userId}, reviewed_at = now(), review_note = ${input.note.trim()},
    reliability = case when ${input.decision} = 'approved' then 'verified_fact' else reliability end where id = ${input.id}`;
  await log(tx, ctx, `evidence.${input.decision}`, 'evidence', input.id);
  if (e.opportunity_id) await recomputeScore(tx, ctx, e.opportunity_id as string);
}

// ---------------------------------------------------------------------------
// Competitors, products, prices and observations
// ---------------------------------------------------------------------------
export const CompetitorSchema = z.object({
  name: req(160), website: url, country: z.preprocess(blank, country.nullable()).optional().transform((v) => v ?? null), markets: countries, categories: z.array(z.string().trim().max(60)).max(20).default([]),
  kind: z.enum(['direct', 'indirect', 'aspirational', 'substitute']).default('direct'), positioning: opt(1000), audienceHypothesis: opt(1000), priceRange: opt(200), shippingTerms: opt(500), returnPolicy: opt(500),
  socialLinks: z.record(z.string(), z.string().max(400)).default({}), trustSignals: opt(1000), claims: opt(1500), strengths: opt(1500), weaknesses: opt(1500), differentiation: opt(1500),
  thirdPartyEstimates: opt(1000), lastResearchedOn: optDate, isFictional: z.boolean().default(false),
});
export async function createCompetitor(tx: Tx, ctx: Ctx, input: z.input<typeof CompetitorSchema>) {
  const d = CompetitorSchema.parse(input);
  const domain = domainOf(d.website);
  if (domain) { const [x] = await tx`select name from research.competitors where brand_id = ${ctx.brandId} and domain = ${domain}`; if (x) throw new Error(`Duplicate: "${x.name}" already uses ${domain}.`); }
  const social = Object.fromEntries(Object.entries(d.socialLinks).map(([k, v]) => [k, safeUrl(v)]).filter(([, v]) => v));
  if (d.thirdPartyEstimates && !/estimate/i.test(d.thirdPartyEstimates)) throw new Error('Third-party figures must be labelled as estimates and name their source (e.g. "Estimate from <tool>, Nov 2026: …").');
  const [r] = await tx`insert into research.competitors (brand_id, name, domain, website, country, markets, categories, kind, positioning, audience_hypothesis, price_range, shipping_terms, return_policy, social_links,
      trust_signals, claims, strengths, weaknesses, differentiation, third_party_estimates, last_researched_on, is_fictional, created_by)
    values (${ctx.brandId}, ${d.name}, ${domain}, ${d.website}, ${d.country}, ${d.markets}, ${d.categories}, ${d.kind}, ${d.positioning}, ${d.audienceHypothesis}, ${d.priceRange}, ${d.shippingTerms}, ${d.returnPolicy},
      ${tx.json(social as never)}, ${d.trustSignals}, ${d.claims}, ${d.strengths}, ${d.weaknesses}, ${d.differentiation}, ${d.thirdPartyEstimates}, ${d.lastResearchedOn ?? ctx.today}, ${d.isFictional}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'competitor.created', 'competitor', r!.id, { name: d.name });
  return r!.id as string;
}
export async function setWatchlist(tx: Tx, ctx: Ctx, id: string, on: boolean) {
  await one(tx, 'competitors', id, ctx.brandId);
  await tx`update research.competitors set watchlist = ${on} where id = ${id}`;
  await log(tx, ctx, on ? 'competitor.watch' : 'competitor.unwatch', 'competitor', id);
}

export const ProductObsSchema = z.object({
  competitorId: uuid, name: req(200), category: opt(80), format: opt(80), size: opt(60), url, currency: z.string().regex(/^[A-Z]{3}$/).default('PKR'),
  priceMinor: optMinor, salePriceMinor: optMinor, offer: opt(300), claims: opt(1000), available: z.boolean().nullable().default(null), observedOn: optDate, isFictional: z.boolean().default(false),
});
/**
 * Records what was observed about a competitor product. Creates the product on first sight (a launch observation),
 * and appends a change observation for every field that differs from the last observation (price, sale price, offer,
 * availability). Re-recording identical values only moves last_seen.
 */
export async function observeProduct(tx: Tx, ctx: Ctx, input: z.input<typeof ProductObsSchema>) {
  const d = ProductObsSchema.parse(input);
  const c = await one(tx, 'competitors', d.competitorId, ctx.brandId);
  const on = d.observedOn ?? ctx.today;
  const at = `${on}T12:00:00Z`;
  const fict = d.isFictional || Boolean(c.is_fictional);
  const [p] = await tx`select * from research.competitor_products where competitor_id = ${d.competitorId} and lower(name) = lower(${d.name})`;
  const obs = async (kind: string, field: string | null, oldV: unknown, newV: unknown, productId: string, summary: string) =>
    tx`insert into research.observations (brand_id, competitor_id, product_id, kind, field, old_value, new_value, price_minor, sale_price_minor, currency, source_url, observed_at, summary, is_fictional, created_by)
       values (${ctx.brandId}, ${d.competitorId}, ${productId}, ${kind}, ${field}, ${oldV === null || oldV === undefined ? null : String(oldV)}, ${newV === null || newV === undefined ? null : String(newV)},
         ${d.priceMinor}, ${d.salePriceMinor}, ${d.currency}, ${d.url}, ${at}, ${summary}, ${fict}, ${ctx.userId})`;
  if (!p) {
    const [r] = await tx`insert into research.competitor_products (brand_id, competitor_id, name, category, format, size, url, currency, price_minor, sale_price_minor, offer, claims, available, first_seen, last_seen, is_fictional)
      values (${ctx.brandId}, ${d.competitorId}, ${d.name}, ${d.category}, ${d.format}, ${d.size}, ${d.url}, ${d.currency}, ${d.priceMinor}, ${d.salePriceMinor}, ${d.offer}, ${d.claims}, ${d.available}, ${on}, ${on}, ${fict}) returning id`;
    await obs('launch', null, null, d.name, r!.id, `First observed: ${d.name}`);
    if (d.priceMinor !== null) await obs('price', 'price', null, d.priceMinor, r!.id, 'First observed price');
    await log(tx, ctx, 'competitor.product_observed', 'competitor', d.competitorId, { product: d.name, new: true });
    return { productId: r!.id as string, changes: ['launch'] };
  }
  const changes: string[] = [];
  if (d.priceMinor !== null && Number(p.price_minor ?? -1) !== d.priceMinor) { changes.push('price'); await obs('price', 'price', p.price_minor, d.priceMinor, p.id, `List price changed`); }
  if ((d.salePriceMinor ?? null) !== (p.sale_price_minor === null ? null : Number(p.sale_price_minor))) { changes.push('discount'); await obs('discount', 'sale_price', p.sale_price_minor, d.salePriceMinor, p.id, d.salePriceMinor === null ? 'Discount ended' : 'Discounted price observed'); }
  if ((d.offer ?? null) !== (p.offer ?? null)) { changes.push('offer'); await obs('offer', 'offer', p.offer, d.offer, p.id, d.offer ? `Offer: ${d.offer}` : 'Offer removed'); }
  if (d.available !== null && d.available !== p.available) { changes.push('availability'); await obs('availability', 'available', p.available, d.available, p.id, d.available ? 'Back in stock' : 'Out of stock'); }
  await tx`update research.competitor_products set last_seen = greatest(last_seen, ${on}::date), price_minor = coalesce(${d.priceMinor}, price_minor), sale_price_minor = ${d.salePriceMinor}, offer = ${d.offer},
    available = coalesce(${d.available}, available), url = coalesce(${d.url}, url), claims = coalesce(${d.claims}, claims) where id = ${p.id}`;
  await tx`update research.competitors set last_researched_on = greatest(coalesce(last_researched_on, ${on}::date), ${on}::date) where id = ${d.competitorId}`;
  if (changes.length) await log(tx, ctx, 'competitor.product_changed', 'competitor', d.competitorId, { product: d.name, changes });
  return { productId: p.id as string, changes };
}
export const NoteObsSchema = z.object({ competitorId: uuid, kind: z.enum(['messaging', 'homepage', 'shipping', 'content', 'review_trend', 'offer', 'ad']), summary: req(1000), newValue: opt(2000), url, observedOn: optDate, isFictional: z.boolean().default(false) });
export async function observeNote(tx: Tx, ctx: Ctx, input: z.input<typeof NoteObsSchema>) {
  const d = NoteObsSchema.parse(input);
  const c = await one(tx, 'competitors', d.competitorId, ctx.brandId);
  await tx`insert into research.observations (brand_id, competitor_id, kind, new_value, source_url, observed_at, summary, is_fictional, created_by)
    values (${ctx.brandId}, ${d.competitorId}, ${d.kind}, ${d.newValue}, ${d.url}, ${`${d.observedOn ?? ctx.today}T12:00:00Z`}, ${d.summary}, ${d.isFictional || Boolean(c.is_fictional)}, ${ctx.userId})`;
  await log(tx, ctx, 'competitor.observed', 'competitor', d.competitorId, { kind: d.kind });
}

// ---------------------------------------------------------------------------
// Advertisement research
// ---------------------------------------------------------------------------
export function adPatterns(a: { hook?: string | null; offer?: string | null; format?: string | null; angle?: string | null }): string[] {
  const t = new Set<string>(); const h = (a.hook ?? '').toLowerCase(), o = (a.offer ?? '').toLowerCase();
  if (h.includes('?')) t.add('question_hook'); if (/\b(i|my|me)\b/.test(h)) t.add('first_person'); if (/\d/.test(h)) t.add('number_hook');
  if (/(pure|real|asli|authentic|lab|tested)/.test(h)) t.add('authenticity'); if (/(why|how|secret|truth|mistake)/.test(h)) t.add('curiosity');
  if (/%|off|discount|sale/.test(o)) t.add('discount_offer'); if (/(free (delivery|shipping))/.test(o)) t.add('free_delivery'); if (/(bundle|buy \d|2x|combo)/.test(o)) t.add('bundle_offer'); if (/(cod|cash on delivery)/.test(o)) t.add('cod');
  if (a.format === 'ugc_video') t.add('ugc'); if (claimFlags(`${a.hook ?? ''} ${a.angle ?? ''}`).length) t.add('health_claim_risk');
  return [...t];
}
export const AdSchema = z.object({
  competitorId: optUuid, advertiser: req(160), product: opt(200), platform: z.enum(['meta', 'tiktok', 'youtube', 'google', 'snapchat', 'other']), format: z.preprocess(blank, z.enum(['static', 'video', 'ugc_video', 'carousel', 'story', 'reel', 'search', 'other']).nullable()).optional().transform((v) => v ?? null),
  hook: opt(400), angle: opt(200), offer: opt(200), cta: opt(60), adUrl: url, landingUrl: url, storagePath: opt(500), firstSeen: optDate, lastSeen: optDate,
  publicStatus: z.preprocess(blank, z.enum(['active', 'inactive', 'unknown']).nullable()).optional().transform((v) => v ?? 'unknown'), notes: opt(2000), isFictional: z.boolean().default(false),
});
export async function createAdRecord(tx: Tx, ctx: Ctx, input: z.input<typeof AdSchema>) {
  const d = AdSchema.parse(input);
  if (d.notes && /\broas\b|\bprofitable\b|\bspend\b/i.test(d.notes) && !/estimate|unknown|not known/i.test(d.notes)) throw new Error('Competitor ROAS, spend or profitability are not observable from a public ad. Remove the claim or label it as an estimate with its source.');
  if (d.competitorId) await one(tx, 'competitors', d.competitorId, ctx.brandId);
  const code = await nextCode(tx, ctx.brandId, 'ad', 'AD');
  const [r] = await tx`insert into research.ad_records (brand_id, code, competitor_id, advertiser, product, platform, format, hook, angle, offer, cta, ad_url, landing_url, storage_path, first_seen, last_seen, public_status, notes, patterns, is_fictional, created_by)
    values (${ctx.brandId}, ${code}, ${d.competitorId}, ${d.advertiser}, ${d.product}, ${d.platform}, ${d.format}, ${d.hook}, ${d.angle}, ${d.offer}, ${d.cta}, ${d.adUrl}, ${d.landingUrl}, ${d.storagePath},
      ${d.firstSeen}, ${d.lastSeen ?? d.firstSeen ?? ctx.today}, ${d.publicStatus}, ${d.notes}, ${adPatterns(d)}, ${d.isFictional}, ${ctx.userId}) returning id`;
  if (d.competitorId) await tx`insert into research.observations (brand_id, competitor_id, kind, new_value, source_url, observed_at, summary, is_fictional, created_by)
    values (${ctx.brandId}, ${d.competitorId}, 'ad', ${d.hook}, ${d.adUrl}, ${`${d.lastSeen ?? d.firstSeen ?? ctx.today}T12:00:00Z`}, ${`Ad on ${d.platform}${d.offer ? `: ${d.offer}` : ''}`}, ${d.isFictional}, ${ctx.userId})`;
  await log(tx, ctx, 'ad.created', 'ad', r!.id, { code });
  return r!.id as string;
}
/**
 * Turns a researched pattern into a Growth brief for an ORIGINAL creative (Growth owns briefs). The brief carries the
 * pattern and angle, never the competitor's hook or assets, and goes through Growth's own review and compliance.
 */
export async function sendAdToGrowth(tx: Tx, ctx: Ctx, adId: string) {
  const a = await one(tx, 'ad_records', adId, ctx.brandId);
  const [g] = await tx`select 1 from growth.settings where brand_id = ${ctx.brandId}`;
  if (!g) throw new Error('Madvert Growth is not set up for this brand yet.');
  const { createBrief } = await import('@/modules/growth/operations');
  const briefId = await createBrief(tx, { brandId: ctx.brandId, userId: ctx.userId, today: ctx.today }, {
    title: `Original concept from research ${a.code}: ${String(a.angle ?? a.product ?? 'pattern').slice(0, 120)}`,
    angle: (a.angle as string | null)?.slice(0, 160) ?? null, format: (a.format as string | null) ?? null, source: 'manual',
    objective: `Research pattern (${(a.patterns as string[]).join(', ') || 'see notes'}) observed in a public ${a.platform} ad by ${a.advertiser}. Create an ORIGINAL concept for our brand: do not copy the hook, script, visuals or claims. Observation is not evidence that the ad was profitable.`,
  });
  await tx`insert into research.handoffs (brand_id, target, kind, title, payload, source_type, source_id, target_ref, created_by)
    values (${ctx.brandId}, 'growth', 'creative_insight', ${`Creative insight ${a.code}`}, ${tx.json({ patterns: a.patterns, platform: a.platform } as never)}, 'ad_record', ${adId}, ${briefId}, ${ctx.userId})
    on conflict (brand_id, kind, source_id) do nothing`;
  await tx`update research.ad_records set sent_to_growth_at = now() where id = ${adId}`;
  await log(tx, ctx, 'ad.sent_to_growth', 'ad', adId, { briefId });
  return briefId;
}

// ---------------------------------------------------------------------------
// Voice of customer
// ---------------------------------------------------------------------------
export const SOURCE_KINDS = ['shopify_review', 'support', 'product_feedback', 'survey', 'competitor_review', 'marketplace_review', 'reddit', 'public_comment', 'other'] as const;
export const ReviewSchema = z.object({
  scope: z.enum(['internal', 'competitor', 'market']), sourceKind: z.enum(SOURCE_KINDS), sourceName: opt(160), sourceUrl: url, competitorId: optUuid, productSku: sku, productLabel: opt(200),
  rating: z.preprocess(blank, z.coerce.number().int().min(1).max(5).nullable()).optional().transform((v) => v ?? null), text: z.string().trim().min(2).max(4000),
  language: z.enum(['en', 'ur', 'roman_ur', 'ar', 'other']).default('en'), observedOn: optDate, isFictional: z.boolean().default(false),
});
/** Adds one observation, masked for personal data and tagged with themes. Returns null when it is a duplicate. */
export async function addReview(tx: Tx, ctx: Ctx, input: z.input<typeof ReviewSchema>): Promise<string | null> {
  const d = ReviewSchema.parse(input);
  if (d.scope === 'internal' && ['competitor_review'].includes(d.sourceKind)) throw new Error('Competitor reviews belong to the competitor scope.');
  if (d.scope === 'competitor' && !d.competitorId && !d.productLabel) throw new Error('Say which competitor or product the review is about.');
  if (d.competitorId) await one(tx, 'competitors', d.competitorId, ctx.brandId);
  const text = maskPii(d.text);
  const [r] = await tx`insert into research.review_observations (brand_id, scope, source_kind, source_name, source_url, competitor_id, product_sku, product_label, rating, text, text_hash, language, themes, sentiment, observed_on, is_fictional, created_by)
    values (${ctx.brandId}, ${d.scope}, ${d.sourceKind}, ${d.sourceName}, ${d.sourceUrl}, ${d.competitorId}, ${d.productSku}, ${d.productLabel}, ${d.rating}, ${text}, ${textHash(text)}, ${d.language}, ${tagThemes(text)},
      ${sentimentFrom(d.rating)}, ${d.observedOn ?? ctx.today}, ${d.isFictional}, ${ctx.userId}) on conflict (brand_id, source_kind, text_hash) do nothing returning id`;
  return (r?.id as string) ?? null;
}
/** CSV import: columns text (required), rating, product, sku, source_url, date, language. Reviewer names are ignored. */
export async function importReviews(tx: Tx, ctx: Ctx, input: { csv: string; scope: 'internal' | 'competitor' | 'market'; sourceKind: (typeof SOURCE_KINDS)[number]; sourceName: string | null; competitorId: string | null }) {
  const Papa = (await import('papaparse')).default;
  const parsed = Papa.parse<Record<string, string>>(input.csv.trim(), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_') });
  if (!parsed.meta.fields?.includes('text')) throw new Error('The CSV needs a "text" column (other columns: rating, product, sku, source_url, date, language).');
  if (parsed.data.length > 5000) throw new Error('Import at most 5,000 rows at a time.');
  let added = 0, duplicates = 0, skipped = 0;
  for (const row of parsed.data) {
    if (!row.text?.trim()) { skipped++; continue; }
    const id = await addReview(tx, ctx, { scope: input.scope, sourceKind: input.sourceKind, sourceName: input.sourceName, competitorId: input.competitorId, text: row.text, rating: row.rating ?? '', productSku: row.sku ?? null,
      productLabel: row.product ?? null, sourceUrl: row.source_url ? safeUrl(row.source_url) : null, observedOn: /^\d{4}-\d{2}-\d{2}$/.test(row.date ?? '') ? row.date : null, language: (['en', 'ur', 'roman_ur', 'ar'].includes(row.language ?? '') ? row.language : 'en') as never });
    if (id) added++; else duplicates++;
  }
  await log(tx, ctx, 'reviews.imported', 'review_import', ctx.brandId, { added, duplicates, skipped, scope: input.scope, sourceKind: input.sourceKind });
  return { added, duplicates, skipped };
}

export async function createImprovement(tx: Tx, ctx: Ctx, input: { productSku: string | null; theme: string; title: string; hypothesis: string; requestKind: string; reviewIds?: string[] }) {
  if (input.hypothesis.trim().length < 20) throw new Error('Write the hypothesis to investigate (at least a sentence).');
  const ids = input.reviewIds?.length ? input.reviewIds : (await tx`select id from research.review_observations where brand_id = ${ctx.brandId} and scope = 'internal' and ${input.theme} = any(themes)
    and (${input.productSku}::text is null or product_sku = ${input.productSku}) order by observed_on desc limit 50`).map((r) => r.id as string);
  const code = await nextCode(tx, ctx.brandId, 'improvement', 'IMP');
  const [r] = await tx`insert into research.improvements (brand_id, code, product_sku, title, hypothesis, theme, evidence_count, evidence_ids, request_kind, is_fictional, created_by)
    values (${ctx.brandId}, ${code}, ${input.productSku?.toUpperCase() ?? null}, ${input.title.trim().slice(0, 200)}, ${input.hypothesis.trim()}, ${input.theme}, ${ids.length}, ${ids}::uuid[],
      ${['supplier_investigation', 'packaging_investigation', 'formulation_review', 'messaging_review', 'other'].includes(input.requestKind) ? input.requestKind : 'other'}, ${await isDemo(tx, ctx.brandId)}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'improvement.created', 'improvement', r!.id, { code, evidence: ids.length });
  return r!.id as string;
}
/** Approve (and send to Supply as an investigation request), or close. The observation is never treated as a confirmed defect. */
export async function decideImprovement(tx: Tx, ctx: Ctx, id: string, decision: 'approve' | 'close' | 'confirmed' | 'not_confirmed') {
  const m = await one(tx, 'improvements', id, ctx.brandId);
  if (decision === 'approve') {
    if (m.status !== 'proposed') throw new Error('Only a proposed improvement can be approved.');
    const kind = m.request_kind === 'packaging_investigation' ? 'packaging_investigation' : 'supplier_investigation';
    await tx`insert into research.handoffs (brand_id, target, kind, title, payload, source_type, source_id, created_by)
      values (${ctx.brandId}, 'supply', ${kind}, ${`${m.code}: ${m.title}`}, ${tx.json({ sku: m.product_sku, hypothesis: m.hypothesis, evidenceCount: m.evidence_count, note: 'Customer observations to investigate; not a confirmed manufacturing defect.' } as never)}, 'improvement', ${id}, ${ctx.userId})
      on conflict (brand_id, kind, source_id) do nothing`;
    await tx`update research.improvements set status = 'sent', decided_by = ${ctx.userId}, decided_at = now() where id = ${id}`;
  } else await tx`update research.improvements set status = ${decision === 'close' ? 'closed' : decision} where id = ${id}`;
  await log(tx, ctx, `improvement.${decision}`, 'improvement', id);
}

// ---------------------------------------------------------------------------
// Avatars and positioning
// ---------------------------------------------------------------------------
export const AvatarSchema = z.object({
  opportunityId: optUuid, productSku: sku, market: country.default('PK'), name: req(120), segment: opt(300), demographics: opt(600), problems: opt(2000), desiredOutcomes: opt(2000), motivations: opt(2000),
  objections: opt(2000), alternatives: opt(1000), trustRequirements: opt(1000), customerLanguage: opt(2000),
  awarenessStage: z.preprocess(blank, z.enum(['unaware', 'problem_aware', 'solution_aware', 'product_aware', 'most_aware']).nullable()).optional().transform((v) => v ?? null),
  priceSensitivity: level, positioning: opt(1500), valueProposition: opt(1000), evidenceNote: opt(1000), isFictional: z.boolean().default(false),
});
export async function createAvatar(tx: Tx, ctx: Ctx, input: z.input<typeof AvatarSchema>) {
  const d = AvatarSchema.parse(input);
  if (d.opportunityId) await one(tx, 'opportunities', d.opportunityId, ctx.brandId);
  if (/\b(religio|sect|ethnic|caste|sexual|disease|diagnos|pregnan|politic)\w*/i.test(`${d.demographics ?? ''} ${d.segment ?? ''}`)) throw new Error('Do not record sensitive personal characteristics (religion, ethnicity, health conditions, sexuality, politics) in avatars.');
  const [r] = await tx`insert into research.avatars (brand_id, opportunity_id, product_sku, market, name, segment, demographics, problems, desired_outcomes, motivations, objections, alternatives, trust_requirements, customer_language,
      awareness_stage, price_sensitivity, positioning, value_proposition, evidence_note, is_fictional, created_by)
    values (${ctx.brandId}, ${d.opportunityId}, ${d.productSku}, ${d.market}, ${d.name}, ${d.segment}, ${d.demographics}, ${d.problems}, ${d.desiredOutcomes}, ${d.motivations}, ${d.objections}, ${d.alternatives}, ${d.trustRequirements},
      ${d.customerLanguage}, ${d.awarenessStage}, ${d.priceSensitivity}, ${d.positioning}, ${d.valueProposition}, ${d.evidenceNote}, ${d.isFictional}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'avatar.created', 'avatar', r!.id);
  return r!.id as string;
}
export async function setAvatarStatus(tx: Tx, ctx: Ctx, id: string, status: 'validated' | 'rejected' | 'hypothesis') {
  const a = await one(tx, 'avatars', id, ctx.brandId);
  if (status === 'validated' && !a.evidence_note) throw new Error('Record the evidence that validates this avatar first.');
  await tx`update research.avatars set status = ${status} where id = ${id}`;
  await log(tx, ctx, `avatar.${status}`, 'avatar', id);
}
/** Sends a validated avatar to Growth as customer-research items (Growth keeps them as hypotheses until its own approver validates). */
export async function sendAvatarToGrowth(tx: Tx, ctx: Ctx, id: string) {
  const a = await one(tx, 'avatars', id, ctx.brandId);
  if (a.status !== 'validated') throw new Error('Only validated avatars go to Marketing.');
  const flags = claimFlags([a.positioning, a.value_proposition, a.desired_outcomes].join(' '));
  if (flags.length) throw new Error(`Positioning contains health-claim language (${flags.join(', ')}). Remove it or have it reviewed before it can go to Marketing.`);
  const [g] = await tx`select 1 from growth.settings where brand_id = ${ctx.brandId}`;
  if (!g) throw new Error('Madvert Growth is not set up for this brand yet.');
  const { createResearch } = await import('@/modules/growth/operations');
  const gctx = { brandId: ctx.brandId, userId: ctx.userId, today: ctx.today };
  const items: [string, string, string | null][] = [['persona', a.name as string, [a.segment, a.value_proposition].filter(Boolean).join(' — ') || null]];
  for (const [kind, field] of [['objection', 'objections'], ['motivation', 'motivations'], ['problem', 'problems'], ['customer_language', 'customer_language']] as const)
    for (const line of String(a[field] ?? '').split(/\n|;/).map((x) => x.trim()).filter(Boolean).slice(0, 5)) items.push([kind, line.slice(0, 200), null]);
  for (const [kind, title, detail] of items) await createResearch(tx, gctx, { kind: kind as never, title, detail, productSku: a.product_sku as string | null, market: a.market as string, evidenceSource: `Madvert Research avatar (${a.evidence_note ? 'validated with evidence' : 'hypothesis'})`, evidenceCount: 0 } as never);
  await tx`insert into research.handoffs (brand_id, target, kind, title, payload, source_type, source_id, created_by) values (${ctx.brandId}, 'growth', 'positioning', ${`Avatar: ${a.name}`}, ${tx.json({ items: items.length } as never)}, 'avatar', ${id}, ${ctx.userId}) on conflict (brand_id, kind, source_id) do nothing`;
  await tx`update research.avatars set sent_to_growth_at = now() where id = ${id}`;
  await log(tx, ctx, 'avatar.sent_to_growth', 'avatar', id, { items: items.length });
  return items.length;
}

// ---------------------------------------------------------------------------
// Markets
// ---------------------------------------------------------------------------
export const MarketSchema = z.object({ country, name: req(80), currency: z.preprocess(blank, z.string().regex(/^[A-Z]{3}$/).nullable()).optional().transform((v) => v ?? null),
  paymentMethods: opt(1000), codSuitability: opt(1000), deliveryExpectations: opt(1000), channels: opt(1000), advertisingNotes: opt(1000), localization: opt(1000), importRequirements: opt(2000),
  regulatoryNotes: opt(2000), risks: opt(2000), customerPreferences: opt(1500), sources: opt(2000), lastReviewedOn: optDate, isFictional: z.boolean().default(false) });
export async function upsertMarket(tx: Tx, ctx: Ctx, input: z.input<typeof MarketSchema>) {
  const d = MarketSchema.parse(input);
  if ((d.importRequirements || d.regulatoryNotes) && !d.sources) throw new Error('Regulatory and import notes need their sources (official links and the date checked).');
  const [r] = await tx`insert into research.markets (brand_id, country, name, currency, payment_methods, cod_suitability, delivery_expectations, channels, advertising_notes, localization, import_requirements, regulatory_notes, risks, customer_preferences, sources, last_reviewed_on, is_fictional)
    values (${ctx.brandId}, ${d.country}, ${d.name}, ${d.currency}, ${d.paymentMethods}, ${d.codSuitability}, ${d.deliveryExpectations}, ${d.channels}, ${d.advertisingNotes}, ${d.localization}, ${d.importRequirements}, ${d.regulatoryNotes}, ${d.risks}, ${d.customerPreferences}, ${d.sources}, ${d.lastReviewedOn ?? ctx.today}, ${d.isFictional})
    on conflict (brand_id, country) do update set name = excluded.name, currency = excluded.currency, payment_methods = excluded.payment_methods, cod_suitability = excluded.cod_suitability, delivery_expectations = excluded.delivery_expectations,
      channels = excluded.channels, advertising_notes = excluded.advertising_notes, localization = excluded.localization, import_requirements = excluded.import_requirements, regulatory_notes = excluded.regulatory_notes, risks = excluded.risks,
      customer_preferences = excluded.customer_preferences, sources = excluded.sources, last_reviewed_on = excluded.last_reviewed_on returning id`;
  await log(tx, ctx, 'market.saved', 'market', r!.id, { country: d.country });
  return r!.id as string;
}
export async function assessMarket(tx: Tx, ctx: Ctx, input: { opportunityId: string; marketId: string; ratings: Record<string, number | null>; scenario?: string | null; notes?: string | null; isFictional?: boolean }) {
  await one(tx, 'opportunities', input.opportunityId, ctx.brandId); await one(tx, 'markets', input.marketId, ctx.brandId);
  const ratings = Object.fromEntries(Object.entries(input.ratings).filter(([, v]) => v !== null && Number.isFinite(v)).map(([k, v]) => [k, Math.max(0, Math.min(5, Number(v)))]));
  const { score } = scoreMarket(ratings);
  await tx`insert into research.market_assessments (brand_id, opportunity_id, market_id, ratings, score, scenario, notes, is_fictional, created_by)
    values (${ctx.brandId}, ${input.opportunityId}, ${input.marketId}, ${tx.json(ratings as never)}, ${score}, ${input.scenario ?? null}, ${input.notes ?? null}, ${input.isFictional ?? false}, ${ctx.userId})
    on conflict (opportunity_id, market_id) do update set ratings = excluded.ratings, score = excluded.score, scenario = excluded.scenario, notes = excluded.notes, updated_at = now()`;
  await log(tx, ctx, 'market.assessed', 'opportunity', input.opportunityId, { marketId: input.marketId, score });
  return score;
}

// ---------------------------------------------------------------------------
// Supplier discovery (handoff to Madvert Supply, which owns suppliers)
// ---------------------------------------------------------------------------
export const SUPPLIER_FLOW: Record<string, string[]> = {
  discovered: ['under_research', 'rejected'], under_research: ['contacted', 'rejected'], contacted: ['quotation_requested', 'rejected'], quotation_requested: ['sample_requested', 'verified', 'rejected'],
  sample_requested: ['verified', 'rejected'], verified: ['approved', 'rejected'], approved: ['rejected'], rejected: ['under_research'],
};
export const CandidateSchema = z.object({
  opportunityId: optUuid, name: req(160), kind: z.enum(['raw_material', 'packaging', 'supplement_manufacturer', 'private_label', 'contract_manufacturer', 'laboratory', 'warehouse', 'distributor', 'sourcing_partner']),
  country: z.preprocess(blank, country.nullable()).optional().transform((v) => v ?? null), city: opt(80), website: url, capabilities: opt(2000), moqNote: opt(300), leadTimeNote: opt(300), certificationsClaimed: opt(600),
  sourceUrls: z.array(z.string()).max(10).default([]), isFictional: z.boolean().default(false),
});
export async function createCandidate(tx: Tx, ctx: Ctx, input: z.input<typeof CandidateSchema>) {
  const d = CandidateSchema.parse(input);
  if (d.opportunityId) await one(tx, 'opportunities', d.opportunityId, ctx.brandId);
  const [inSupply] = await tx`select name from supply.suppliers where brand_id = ${ctx.brandId} and lower(name) = lower(${d.name})`;
  if (inSupply) throw new Error(`"${inSupply.name}" is already a supplier in Madvert Supply. Work with it there instead of creating a second record.`);
  const sources = d.sourceUrls.map((u) => safeUrl(u)).filter(Boolean) as string[];
  if (d.leadTimeNote && !sources.length) throw new Error('A lead time needs the source it came from (quotation, website, call note link).');
  const [r] = await tx`insert into research.supplier_candidates (brand_id, opportunity_id, name, kind, country, city, website, capabilities, moq_note, lead_time_note, certifications_claimed, source_urls, is_fictional, created_by)
    values (${ctx.brandId}, ${d.opportunityId}, ${d.name}, ${d.kind}, ${d.country}, ${d.city}, ${d.website}, ${d.capabilities}, ${d.moqNote}, ${d.leadTimeNote}, ${d.certificationsClaimed}, ${sources}, ${d.isFictional}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'supplier_candidate.created', 'supplier_candidate', r!.id, { name: d.name });
  if (d.opportunityId) await recomputeScore(tx, ctx, d.opportunityId);
  return r!.id as string;
}
export async function moveCandidate(tx: Tx, ctx: Ctx, id: string, to: string, note?: string | null) {
  const c = await one(tx, 'supplier_candidates', id, ctx.brandId);
  if (!SUPPLIER_FLOW[c.status as string]?.includes(to)) throw new Error(`Cannot move from ${String(c.status).replace(/_/g, ' ')} to ${to.replace(/_/g, ' ')}.`);
  if (to === 'verified' && !note?.trim()) throw new Error('Describe what was verified (documents seen, sample result, visit).');
  await tx`update research.supplier_candidates set status = ${to}, verification_note = coalesce(${note ?? null}, verification_note) where id = ${id}`;
  await log(tx, ctx, 'supplier_candidate.status', 'supplier_candidate', id, { from: c.status, to });
  if (c.opportunity_id) await recomputeScore(tx, ctx, c.opportunity_id as string);
}
/** Creates the supplier in Madvert Supply with Supply's own function (also links the Profit vendor), once approved. */
export async function transferCandidate(tx: Tx, ctx: Ctx, id: string) {
  const c = await one(tx, 'supplier_candidates', id, ctx.brandId);
  if (c.status !== 'approved') throw new Error('Approve the candidate before transferring it to Supply.');
  if (c.supply_supplier_id) throw new Error('Already transferred to Supply.');
  const [s] = await tx`select 1 from supply.settings where brand_id = ${ctx.brandId}`;
  if (!s) throw new Error('Madvert Supply is not set up for this brand yet.');
  const { createSupplier } = await import('@/modules/supply/catalog');
  const vendorType = ({ raw_material: 'raw_material', packaging: 'packaging', supplement_manufacturer: 'manufacturing', private_label: 'manufacturing', contract_manufacturer: 'manufacturing' } as Record<string, string>)[c.kind as string] ?? 'other';
  const supplierId = await createSupplier(tx, { brandId: ctx.brandId, userId: ctx.userId, today: ctx.today }, {
    name: c.name as string, city: c.city as string | null, country: (c.country as string | null) ?? 'PK', isSampleProfile: Boolean(c.is_fictional), vendorType: vendorType as never,
    notes: [`From Madvert Research (${String(c.kind).replace(/_/g, ' ')}).`, c.capabilities, c.verification_note ? `Verified: ${c.verification_note}` : null, c.certifications_claimed ? `Certifications claimed (verify documents): ${c.certifications_claimed}` : null].filter(Boolean).join('\n').slice(0, 2000),
  });
  await tx`update research.supplier_candidates set supply_supplier_id = ${supplierId}, transferred_at = now() where id = ${id}`;
  await tx`insert into research.handoffs (brand_id, target, kind, title, payload, source_type, source_id, status, target_ref, created_by)
    values (${ctx.brandId}, 'supply', 'supplier_candidate', ${`Supplier: ${c.name}`}, ${tx.json({ kind: c.kind } as never)}, 'supplier_candidate', ${id}, 'done', ${supplierId}, ${ctx.userId}) on conflict (brand_id, kind, source_id) do nothing`;
  await log(tx, ctx, 'supplier_candidate.transferred', 'supplier_candidate', id, { supplierId });
  return supplierId;
}

// ---------------------------------------------------------------------------
// Development pipeline
// ---------------------------------------------------------------------------
export const DEV_STAGES = ['backlog', 'research', 'validation', 'sourcing', 'samples', 'testing', 'finalization', 'approved', 'pre_launch', 'launched'] as const;
export const DEV_CHECKS: [string, string][] = [['spec', 'Product specification'], ['packaging', 'Packaging specification'], ['quotes', 'Supplier quotations'], ['samples', 'Samples received'], ['testing', 'Product testing'],
  ['feedback', 'Customer feedback'], ['costing', 'Costing confirmed'], ['quality', 'Quality verification (CoA / lab report)'], ['compliance', 'Compliance review signed'], ['photography', 'Product photography'], ['marketing', 'Marketing preparation']];
export async function createDevProject(tx: Tx, ctx: Ctx, input: { title: string; opportunityId?: string | null; owner?: string | null; dueOn?: string | null; isFictional?: boolean }) {
  if (input.title.trim().length < 2) throw new Error('Give the project a title.');
  if (input.opportunityId) await one(tx, 'opportunities', input.opportunityId, ctx.brandId);
  const code = await nextCode(tx, ctx.brandId, 'dev', 'DEV');
  const [r] = await tx`insert into research.dev_projects (brand_id, code, opportunity_id, title, owner, due_on, started_on, is_fictional, created_by)
    values (${ctx.brandId}, ${code}, ${input.opportunityId ?? null}, ${input.title.trim().slice(0, 200)}, ${input.owner ?? null}, ${input.dueOn ?? null}, ${ctx.today}, ${input.isFictional ?? false}, ${ctx.userId}) returning id`;
  await tx`insert into research.dev_events (brand_id, project_id, to_stage, user_id) values (${ctx.brandId}, ${r!.id}, 'backlog', ${ctx.userId})`;
  await log(tx, ctx, 'dev.created', 'dev_project', r!.id, { code });
  return r!.id as string;
}
export async function moveDevProject(tx: Tx, ctx: Ctx, input: { id: string; to: string; note?: string | null; checks?: Record<string, boolean> }) {
  const p = await one(tx, 'dev_projects', input.id, ctx.brandId);
  if (![...DEV_STAGES, 'cancelled'].includes(input.to as never)) throw new Error('Unknown stage');
  const checklist = { ...(p.checklist as Record<string, boolean>), ...(input.checks ?? {}) };
  if (['approved', 'pre_launch', 'launched'].includes(input.to)) {
    const missing = DEV_CHECKS.filter(([k]) => !['photography', 'marketing'].includes(k) || input.to !== 'approved').filter(([k]) => !checklist[k]).map(([, l]) => l);
    if (missing.length) throw new Error(`Before "${input.to.replace(/_/g, ' ')}", complete: ${missing.join(', ')}.`);
    if (p.opportunity_id) { const [o] = await tx`select stage from research.opportunities where id = ${p.opportunity_id}`; if (o?.stage !== 'approved') throw new Error('The linked opportunity must be approved in Product Validation first.'); }
  }
  await tx`update research.dev_projects set stage = ${input.to}, checklist = ${tx.json(checklist as never)} where id = ${input.id}`;
  if (p.stage !== input.to) await tx`insert into research.dev_events (brand_id, project_id, from_stage, to_stage, note, user_id) values (${ctx.brandId}, ${input.id}, ${p.stage}, ${input.to}, ${input.note ?? null}, ${ctx.userId})`;
  await log(tx, ctx, 'dev.moved', 'dev_project', input.id, { from: p.stage, to: input.to });
}
/** Launch handoff package: one request to Growth (launch plan) and one to Supply (production / stock), with the evidence summary. */
export async function sendLaunchPackage(tx: Tx, ctx: Ctx, id: string) {
  const p = await one(tx, 'dev_projects', id, ctx.brandId);
  if (!['approved', 'pre_launch'].includes(p.stage as string)) throw new Error('Send the launch package once the project is approved.');
  const [o] = p.opportunity_id ? await tx`select code, name, product_sku, score, verdict, target_markets from research.opportunities where id = ${p.opportunity_id}` : [];
  const [f] = p.opportunity_id ? await tx`select results from research.feasibility where opportunity_id = ${p.opportunity_id} and scenario = 'base'` : [];
  const payload = { project: p.code, title: p.title, opportunity: o ?? null, spec: p.spec, base: f?.results ? { contributionPerOrderMinor: f.results.contributionPerOrderMinor, breakEvenCpaMinor: f.results.breakEvenCpaMinor } : null, note: 'Estimates from research assumptions, not results.' };
  for (const target of ['growth', 'supply'] as const)
    await tx`insert into research.handoffs (brand_id, target, kind, title, payload, source_type, source_id, created_by)
      values (${ctx.brandId}, ${target}, 'launch_package', ${`Launch package ${p.code}: ${p.title}`}, ${tx.json(payload as never)}, ${'dev_project:' + target}, ${id}, ${ctx.userId})
      on conflict (brand_id, kind, source_id) do update set payload = excluded.payload, status = 'sent'`;
  await log(tx, ctx, 'dev.launch_package', 'dev_project', id);
}
export async function answerHandoff(tx: Tx, ctx: Ctx, id: string, status: 'accepted' | 'declined' | 'done', note: string | null) {
  await one(tx, 'handoffs', id, ctx.brandId);
  await tx`update research.handoffs set status = ${status}, answered_by = ${ctx.userId}, answered_at = now(), answer_note = ${note} where id = ${id}`;
  await log(tx, ctx, `handoff.${status}`, 'handoff', id);
}

export async function setAlertStatus(tx: Tx, ctx: Ctx, id: string, status: 'acknowledged' | 'resolved') {
  await tx`update research.alerts set status = ${status}, resolved_at = case when ${status} = 'resolved' then now() else resolved_at end, resolved_by = case when ${status} = 'resolved' then ${ctx.userId}::uuid else resolved_by end
    where id = ${id} and brand_id = ${ctx.brandId}`;
}

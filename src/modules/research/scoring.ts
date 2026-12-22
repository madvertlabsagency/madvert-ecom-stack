/**
 * Product opportunity scoring (docs/research/PRODUCT_SCORING_RULES.md). Deterministic and transparent: every component is
 * a 0..5 rating with a weight, the score is the weighted average scaled to 100, and the result lists each component's
 * points and where its value came from. AI may explain a score; it never produces one.
 *
 * A high score means "the evidence we have looks favourable", never "this will sell".
 */

export type ComponentKey =
  | 'demand_evidence' | 'demand_stability' | 'competitive_intensity' | 'margin_potential' | 'repeat_purchase' | 'sourcing_feasibility'
  | 'supplier_availability' | 'differentiation' | 'shipping_suitability' | 'acquisition_feasibility' | 'brand_fit' | 'quality_risk'
  | 'regulatory_complexity' | 'working_capital' | 'evidence_completeness';

/** `risk: true` components are rated as "how favourable" too (5 = low risk), so higher is always better. */
export const COMPONENTS: { key: ComponentKey; label: string; help: string; risk?: boolean; derived?: boolean }[] = [
  { key: 'demand_evidence', label: 'Demand evidence', help: '5 = several independent, dated sources show people actively look for and buy this. 0 = none.' },
  { key: 'demand_stability', label: 'Demand stability', help: '5 = stable or growing for 2+ years. 1 = fad or sharply seasonal. Rate only with trend evidence.' },
  { key: 'competitive_intensity', label: 'Competitive intensity (5 = room to enter)', help: '5 = few credible competitors. 0 = saturated by strong brands.', risk: true },
  { key: 'margin_potential', label: 'Margin potential', help: 'Derived from the base feasibility scenario when it exists (contribution margin bands), else rated.', derived: true },
  { key: 'repeat_purchase', label: 'Repeat purchase potential', help: '5 = consumable used daily. 0 = one-off purchase.' },
  { key: 'sourcing_feasibility', label: 'Sourcing feasibility', help: '5 = we can make or source it with known processes. 0 = unknown how.' },
  { key: 'supplier_availability', label: 'Supplier availability', help: 'Derived from supplier candidates linked to this opportunity (verified or approved count most), else rated.', derived: true },
  { key: 'differentiation', label: 'Differentiation', help: '5 = a meaningful, provable difference customers care about. 0 = me-too.' },
  { key: 'shipping_suitability', label: 'Shipping suitability', help: '5 = light, robust, no temperature needs. 0 = fragile, liquid or perishable.', risk: true },
  { key: 'acquisition_feasibility', label: 'Customer acquisition feasibility', help: '5 = we can reach buyers with channels and angles we already run.' },
  { key: 'brand_fit', label: 'Brand compatibility', help: '5 = clearly fits the brand promise and audience.' },
  { key: 'quality_risk', label: 'Quality risk (5 = low risk)', help: '0 = authenticity, contamination or consistency risks we cannot yet control.', risk: true },
  { key: 'regulatory_complexity', label: 'Regulatory complexity (5 = simple)', help: '0 = registration or claims rules we cannot yet meet in the target market.', risk: true },
  { key: 'working_capital', label: 'Working capital need (5 = small)', help: '0 = large MOQ or inventory investment relative to our cash.', risk: true },
  { key: 'evidence_completeness', label: 'Evidence completeness', help: 'Derived from the evidence recorded (demand, competition, customer, cost, supplier).', derived: true },
];

export type Weights = Record<ComponentKey, number>;
const w = (o: Partial<Weights>): Weights => Object.fromEntries(COMPONENTS.map((c) => [c.key, o[c.key] ?? 5])) as Weights;
/** Weight presets per business model. A brand can override any weight in Research settings. */
export const PROFILES: Record<string, { label: string; weights: Weights }> = {
  dtc_wellness: { label: 'DTC wellness (default)', weights: w({ demand_evidence: 12, demand_stability: 6, competitive_intensity: 6, margin_potential: 10, repeat_purchase: 9, sourcing_feasibility: 6, supplier_availability: 4, differentiation: 9, shipping_suitability: 4, acquisition_feasibility: 7, brand_fit: 7, quality_risk: 7, regulatory_complexity: 6, working_capital: 4, evidence_completeness: 6 }) },
  private_label: { label: 'Private label / contract manufacturing', weights: w({ demand_evidence: 12, demand_stability: 7, competitive_intensity: 7, margin_potential: 11, repeat_purchase: 7, sourcing_feasibility: 8, supplier_availability: 7, differentiation: 7, shipping_suitability: 4, acquisition_feasibility: 6, brand_fit: 5, quality_risk: 7, regulatory_complexity: 6, working_capital: 6, evidence_completeness: 6 }) },
  marketplace: { label: 'Marketplace-led (Daraz, Amazon)', weights: w({ demand_evidence: 14, demand_stability: 7, competitive_intensity: 10, margin_potential: 10, repeat_purchase: 5, sourcing_feasibility: 6, supplier_availability: 5, differentiation: 7, shipping_suitability: 7, acquisition_feasibility: 5, brand_fit: 3, quality_risk: 6, regulatory_complexity: 5, working_capital: 5, evidence_completeness: 5 }) },
  export_market: { label: 'New export market', weights: w({ demand_evidence: 12, demand_stability: 6, competitive_intensity: 7, margin_potential: 10, repeat_purchase: 6, sourcing_feasibility: 5, supplier_availability: 3, differentiation: 8, shipping_suitability: 7, acquisition_feasibility: 6, brand_fit: 5, quality_risk: 7, regulatory_complexity: 10, working_capital: 6, evidence_completeness: 7 }) },
};

export function resolveWeights(profile: string, overrides: Partial<Record<string, unknown>> = {}): Weights {
  const base = (PROFILES[profile] ?? PROFILES.dtc_wellness!).weights;
  const out = { ...base };
  for (const c of COMPONENTS) {
    const v = overrides[c.key];
    if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) out[c.key] = Math.max(0, Math.min(50, Math.round(Number(v))));
  }
  return out;
}

export type Verdict = 'strong' | 'worth_validating' | 'more_research' | 'high_risk' | 'rejected' | 'insufficient_evidence';
export const VERDICT_LABEL: Record<Verdict, string> = {
  strong: 'Strong opportunity', worth_validating: 'Worth validating', more_research: 'Requires more research', high_risk: 'High risk', rejected: 'Rejected', insufficient_evidence: 'Insufficient evidence',
};
export const THRESHOLDS = { strong: 75, worth: 60, more: 40, minCoverage: 0.6, minEvidence: 2, riskGate: 1 } as const;

export interface ScoreInput {
  ratings: Partial<Record<ComponentKey, number | null>>;   // people's 0..5 ratings
  derived: Partial<Record<ComponentKey, number | null>>;   // computed 0..5 values (override ratings for derived components)
  evidenceCount: number;
  rejected?: boolean;
}
export interface ScoreResult {
  score: number | null; verdict: Verdict; coverage: number; gates: string[];
  components: { key: ComponentKey; label: string; value: number | null; weight: number; points: number | null; source: 'derived' | 'rating' | 'missing' }[];
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const clamp05 = (x: number) => Math.max(0, Math.min(5, x));

export function scoreOpportunity(input: ScoreInput, weights: Weights): ScoreResult {
  const total = COMPONENTS.reduce((s, c) => s + weights[c.key], 0);
  let rated = 0, sum = 0;
  const gates: string[] = [];
  const components = COMPONENTS.map((c) => {
    const d = input.derived[c.key];
    const r = input.ratings[c.key];
    const value = d !== undefined && d !== null ? clamp05(d) : r !== undefined && r !== null && Number.isFinite(r) ? clamp05(r) : null;
    const weight = weights[c.key];
    if (value === null) return { key: c.key, label: c.label, value, weight, points: null, source: 'missing' as const };
    rated += weight; sum += (value / 5) * weight;
    if (c.risk && value <= THRESHOLDS.riskGate && weight > 0) gates.push(`${c.label} rated ${value}/5`);
    return { key: c.key, label: c.label, value, weight, points: total ? round1(((value / 5) * weight * 100) / total) : 0, source: d !== undefined && d !== null ? 'derived' as const : 'rating' as const };
  });
  const coverage = total ? Math.round((rated / total) * 1000) / 1000 : 0;
  const score = rated ? round1((sum / rated) * 100) : null;
  let verdict: Verdict;
  if (input.rejected) verdict = 'rejected';
  else if (coverage < THRESHOLDS.minCoverage || input.evidenceCount < THRESHOLDS.minEvidence || score === null) verdict = 'insufficient_evidence';
  else if (gates.length) verdict = 'high_risk';
  else if (score >= THRESHOLDS.strong) verdict = 'strong';
  else if (score >= THRESHOLDS.worth) verdict = 'worth_validating';
  else if (score >= THRESHOLDS.more) verdict = 'more_research';
  else verdict = 'high_risk';
  return { score, verdict, coverage, gates, components };
}

/** Contribution margin (fraction of delivered revenue, base scenario) -> 0..5. */
export function marginBand(cm: number | null | undefined): number | null {
  if (cm === null || cm === undefined || !Number.isFinite(cm)) return null;
  if (cm >= 0.35) return 5; if (cm >= 0.25) return 4; if (cm >= 0.15) return 3; if (cm >= 0.05) return 2; if (cm >= 0) return 1; return 0;
}
/** Evidence categories present -> 0..5 (demand, competition, customer, cost, supplier each count once; a 2nd demand source adds nothing). */
export function evidenceBand(categories: string[]): number {
  const need = ['demand', 'competition', 'customer', 'cost', 'supplier'];
  return need.filter((k) => categories.includes(k)).length;
}
/** Supplier candidates -> 0..5: verified/approved count 2, sample/quotation stages count 1, discovered/under research 0.5. */
export function supplierBand(statuses: string[]): number | null {
  if (!statuses.length) return null;
  const pts = statuses.reduce((s, x) => s + (['verified', 'approved'].includes(x) ? 2 : ['sample_requested', 'quotation_requested', 'contacted'].includes(x) ? 1 : x === 'rejected' ? 0 : 0.5), 0);
  return Math.min(5, Math.round(pts * 2) / 2);
}

/** Plain-language explanation built from the components (no AI). */
export function explainScore(r: ScoreResult): string[] {
  const out: string[] = [];
  if (r.verdict === 'insufficient_evidence') out.push(`Not enough evidence to judge: ${Math.round(r.coverage * 100)}% of the weighted criteria are rated (needs ${THRESHOLDS.minCoverage * 100}%) and at least ${THRESHOLDS.minEvidence} evidence records.`);
  if (r.gates.length) out.push(`Risk gate: ${r.gates.join('; ')}. A risk this high blocks a positive verdict until it is addressed.`);
  const rated = r.components.filter((c) => c.value !== null);
  const strong = rated.filter((c) => c.value! >= 4).sort((a, b) => b.weight - a.weight).slice(0, 3);
  const weak = rated.filter((c) => c.value! <= 2).sort((a, b) => b.weight - a.weight).slice(0, 3);
  const missing = r.components.filter((c) => c.value === null).sort((a, b) => b.weight - a.weight).slice(0, 4);
  if (strong.length) out.push(`Strongest: ${strong.map((c) => `${c.label} ${c.value}/5`).join(', ')}.`);
  if (weak.length) out.push(`Weakest: ${weak.map((c) => `${c.label} ${c.value}/5`).join(', ')}.`);
  if (missing.length) out.push(`Not yet rated: ${missing.map((c) => c.label).join(', ')}.`);
  out.push('A score summarises the evidence recorded so far. It is not a forecast and does not guarantee commercial success.');
  return out;
}

// ---------------------------------------------------------------------------
// Market comparison scorecard (same approach: 0..5 ratings, fixed weights, coverage shown)
// ---------------------------------------------------------------------------
export const MARKET_CRITERIA: { key: string; label: string; weight: number }[] = [
  { key: 'demand', label: 'Demand signals', weight: 20 },
  { key: 'competition', label: 'Room versus competition', weight: 12 },
  { key: 'price_level', label: 'Price level supports margin', weight: 14 },
  { key: 'logistics', label: 'Logistics and landed-cost feasibility', weight: 12 },
  { key: 'payments', label: 'Payment methods / COD fit', weight: 8 },
  { key: 'regulatory', label: 'Regulatory and import simplicity', weight: 14 },
  { key: 'advertising', label: 'Advertising access and cost', weight: 10 },
  { key: 'entry_cost', label: 'Market-entry cost (5 = low)', weight: 10 },
];
export function scoreMarket(ratings: Record<string, number | null | undefined>) {
  let rated = 0, sum = 0; const total = MARKET_CRITERIA.reduce((s, c) => s + c.weight, 0);
  for (const c of MARKET_CRITERIA) { const v = ratings[c.key]; if (v === null || v === undefined || !Number.isFinite(v)) continue; rated += c.weight; sum += (clamp05(v) / 5) * c.weight; }
  return { score: rated ? round1((sum / rated) * 100) : null, coverage: Math.round((rated / total) * 1000) / 1000 };
}

import { describe, expect, it } from 'vitest';
import { COMPONENTS, PROFILES, evidenceBand, explainScore, marginBand, resolveWeights, scoreMarket, scoreOpportunity, supplierBand, type ComponentKey } from '@/modules/research/scoring';
import { deriveScenario, feasibility, type FeasibilityInputs } from '@/modules/research/feasibility';
import { claimFlags, domainOf, likelyDuplicates, maskPii, nameKey, safeUrl, similarity, tagThemes, themeFrequency } from '@/modules/research/text';
import { isDue } from '@/modules/research/alerts';

const all = (v: number) => Object.fromEntries(COMPONENTS.map((c) => [c.key, v])) as Record<ComponentKey, number>;
const W = resolveWeights('dtc_wellness');

describe('opportunity scoring', () => {
  it('scales the weighted average to 100 and lists each component', () => {
    const r = scoreOpportunity({ ratings: all(4), derived: {}, evidenceCount: 5 }, W);
    expect(r.score).toBe(80);
    expect(r.verdict).toBe('strong');
    expect(r.coverage).toBe(1);
    expect(r.components).toHaveLength(15);
    expect(r.components.reduce((s, c) => s + (c.points ?? 0), 0)).toBeCloseTo(80, 0);
  });
  it('maps bands to verdicts', () => {
    expect(scoreOpportunity({ ratings: all(3.25), derived: {}, evidenceCount: 3 }, W).verdict).toBe('worth_validating'); // 65
    expect(scoreOpportunity({ ratings: all(2.5), derived: {}, evidenceCount: 3 }, W).verdict).toBe('more_research');    // 50
    expect(scoreOpportunity({ ratings: all(1.5), derived: {}, evidenceCount: 3 }, W).verdict).toBe('high_risk');        // 30, and risk gates
  });
  it('needs coverage and evidence before judging', () => {
    const few = scoreOpportunity({ ratings: { demand_evidence: 5, differentiation: 5 }, derived: {}, evidenceCount: 5 }, W);
    expect(few.verdict).toBe('insufficient_evidence');
    expect(few.score).toBe(100); // the rated part is perfect, but coverage is too low to say anything
    expect(scoreOpportunity({ ratings: all(5), derived: {}, evidenceCount: 1 }, W).verdict).toBe('insufficient_evidence');
  });
  it('a severe risk blocks a positive verdict regardless of score', () => {
    const r = scoreOpportunity({ ratings: { ...all(5), regulatory_complexity: 1 }, derived: {}, evidenceCount: 6 }, W);
    expect(r.score).toBeGreaterThan(90);
    expect(r.verdict).toBe('high_risk');
    expect(r.gates[0]).toMatch(/Regulatory/);
  });
  it('derived values override ratings and rejection wins', () => {
    const r = scoreOpportunity({ ratings: all(4), derived: { margin_potential: 0 }, evidenceCount: 6 }, W);
    expect(r.components.find((c) => c.key === 'margin_potential')).toMatchObject({ value: 0, source: 'derived' });
    expect(scoreOpportunity({ ratings: all(5), derived: {}, evidenceCount: 6, rejected: true }, W).verdict).toBe('rejected');
  });
  it('weights are configurable and clamped; profiles differ', () => {
    const w = resolveWeights('dtc_wellness', { demand_evidence: '40', quality_risk: -3, bogus: 9 });
    expect(w.demand_evidence).toBe(40); expect(w.quality_risk).toBe(0);
    expect(PROFILES.export_market!.weights.regulatory_complexity).toBeGreaterThan(PROFILES.marketplace!.weights.regulatory_complexity);
    const ratings = { ...all(3), demand_evidence: 5 };
    expect(scoreOpportunity({ ratings, derived: {}, evidenceCount: 3 }, w).score!).toBeGreaterThan(scoreOpportunity({ ratings, derived: {}, evidenceCount: 3 }, W).score!);
  });
  it('explains without AI and always carries the not-a-forecast caveat', () => {
    const lines = explainScore(scoreOpportunity({ ratings: { ...all(4), working_capital: 1 }, derived: {}, evidenceCount: 4 }, W));
    expect(lines.join(' ')).toMatch(/Risk gate/);
    expect(lines.at(-1)).toMatch(/not a forecast/);
  });
  it('bands', () => {
    expect([marginBand(0.4), marginBand(0.3), marginBand(0.2), marginBand(0.1), marginBand(0.01), marginBand(-0.2), marginBand(null)]).toEqual([5, 4, 3, 2, 1, 0, null]);
    expect(evidenceBand(['demand', 'demand', 'customer', 'note'])).toBe(2);
    expect(supplierBand([])).toBeNull();
    expect(supplierBand(['verified', 'quotation_requested', 'discovered'])).toBe(3.5);
    expect(scoreMarket({ demand: 5, regulatory: 0 })).toMatchObject({ score: 58.8, coverage: 0.34 });
  });
});

const BASE: FeasibilityInputs = {
  priceMinor: 300000, discountBp: 1000, taxBp: 1800, rawMaterialMinor: 40000, manufacturingMinor: 10000, packagingMinor: 15000, inboundMinor: 5000,
  courierMinor: 25000, returnCostMinor: 25000, rtoBp: 1500, paymentFeeBp: 300, damageBp: 200, cpaMinor: 80000, fixedLaunchMinor: 2000000, moqUnits: 1000, monthlyOrders: 300, cashCycleMonths: 1,
};

describe('feasibility (hand-checked)', () => {
  it('computes per-order economics in integer minor units', () => {
    const r = feasibility(BASE);
    expect(r.landedMinor).toBe(70000);
    expect(r.grossMinor).toBe(270000);                  // 3,000 − 10%
    expect(r.netRevenueMinor).toBe(228814);             // 270,000 / 1.18
    expect(r.revenuePerOrderMinor).toBe(194492);        // × 0.85
    expect(r.feesMinor).toBe(6885);                     // 270,000 × 0.85 = 229,500 × 3%
    expect(r.productCostMinor).toBe(59500 + 1400);      // 70,000 × 0.85 + 70,000 × 2%
    expect(r.logisticsMinor).toBe(25000 + 3750);        // courier + 15% × 25,000
    expect(r.contributionPerOrderMinor).toBe(194492 - 6885 - 60900 - 28750 - 80000); // 17,957
    expect(r.breakEvenCpaMinor).toBe(17957 + 80000);
    expect(r.breakEvenOrders).toBe(Math.ceil(2000000 / 17957)); // 112
    expect(r.inventoryInvestmentMinor).toBe(70000000);
    expect(r.workingCapitalMinor).toBe(70000000 + 2000000 + 300 * 105000);
    expect(r.grossMarginBp).toBe(6941);
    expect(r.contributionMarginBp).toBe(923);
    expect(r.viable).toBe(true);
  });
  it('flags losing assumptions and rejects bad input', () => {
    const r = feasibility({ ...BASE, cpaMinor: 200000 });
    expect(r.viable).toBe(false); expect(r.breakEvenOrders).toBeNull();
    expect(r.warnings.join(' ')).toMatch(/loses money/);
    expect(() => feasibility({ ...BASE, priceMinor: 12.5 })).toThrow(/whole/);
    expect(() => feasibility({ ...BASE, rtoBp: 12000 })).toThrow(/10000/);
  });
  it('derives conservative and optimistic scenarios with documented adjustments', () => {
    const c = deriveScenario(BASE, 'conservative'), o = deriveScenario(BASE, 'optimistic');
    expect(c.priceMinor).toBe(270000); expect(c.cpaMinor).toBe(104000); expect(c.rtoBp).toBe(2000); expect(c.monthlyOrders).toBe(210);
    expect(o.cpaMinor).toBe(64000); expect(o.rtoBp).toBe(1200);
    expect(feasibility(c).contributionPerOrderMinor).toBeLessThan(feasibility(BASE).contributionPerOrderMinor);
    expect(feasibility(o).contributionPerOrderMinor).toBeGreaterThan(feasibility(BASE).contributionPerOrderMinor);
  });
});

describe('research text rules', () => {
  it('detects duplicates by normalised name and token similarity', () => {
    expect(nameKey('  Shilajit  Gummies! ')).toBe('shilajit gummies');
    expect(similarity('Shilajit Honey Sticks', 'Pure Shilajit Honey Stick')).toBe(1);
    expect(likelyDuplicates('Wild moringa powder', [{ name: 'Moringa Powder (Wild)' }, { name: 'Ashwagandha gummies' }])).toHaveLength(1);
    expect(domainOf('https://www.Example.com/shop')).toBe('example.com');
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('https://example.com/a')).toBe('https://example.com/a');
  });
  it('masks personal data in customer text', () => {
    const m = maskPii('Call me on +92 300 1234567 or mail ali@example.com, order #10234, @ali_k');
    expect(m).not.toMatch(/1234567|example\.com|10234|ali_k/);
  });
  it('tags themes in English and Roman Urdu and reports the sample caveat', () => {
    expect(tagThemes('The spoon is too small and the jar leaked')).toEqual(expect.arrayContaining(['spoon', 'leakage', 'packaging']));
    expect(tagThemes('bohat mehnga hai lekin asli lagta hai')).toEqual(expect.arrayContaining(['price', 'authenticity']));
    const f = themeFrequency([{ id: '1', text: 'spoon broke', themes: ['spoon'], sentiment: 'negative', scope: 'internal' }, { id: '2', text: 'spoon fine', themes: ['spoon'], sentiment: 'positive', scope: 'internal' }]);
    expect(f.themes[0]).toMatchObject({ key: 'spoon', count: 2, negative: 1, share: 1 });
    expect(f.caveat).toMatch(/small sample/);
  });
  it('flags health claims', () => {
    expect(claimFlags('Boosts testosterone and cures fatigue, guaranteed')).toEqual(expect.arrayContaining(['testosterone', 'cures', 'guaranteed']));
    expect(claimFlags('Sourced from Chitral, lab tested for heavy metals')).toEqual([]);
  });
});

describe('research schedules', () => {
  const now = Date.parse('2026-12-16T04:15:00Z');
  it('runs a job that never ran, respects cadence with an hour of slack, and never runs an off job', () => {
    expect(isDue('daily', null, now)).toBe(true);
    expect(isDue('daily', new Date('2026-12-15T04:30:00Z'), now)).toBe(true);   // 23h45m ago: within slack
    expect(isDue('daily', new Date('2026-12-16T01:00:00Z'), now)).toBe(false);
    expect(isDue('weekly', new Date('2026-12-12T04:15:00Z'), now)).toBe(false);
    expect(isDue('weekly', new Date('2026-12-09T04:15:00Z'), now)).toBe(true);
    expect(isDue('off', null, now)).toBe(false);
  });
});

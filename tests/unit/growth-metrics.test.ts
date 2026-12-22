import { describe, expect, it } from 'vitest';
import {
  attributionOverlap, breakEvenCpa, breakEvenRoas, buildUtmUrl, classifyCampaign, comparisonWindows, containsPii, contributionPerPlacedOrder,
  croScore, detectFatigue, efficiency, evaluateExperiment, funnelSteps, healthScore, scalingReadiness, simulate,
  type CampaignSignals, type ReadinessInputs, type SimInputs, type UnitInputs, type CostModel, type VariantResult,
} from '@/modules/growth/metrics';
import { normalizeActId, normalizeInsight, roundDecimal } from '@/modules/growth/providers/meta';

const cost: CostModel = { adTaxBp: 0, paymentFeeBp: 0, codFeeBp: 0, damageRateBp: 0 };
const unit: UnitInputs = { aovMinor: 300000, shippingChargedMinor: 0, cogsMinor: 100000, packagingMinor: 5000, courierMinor: 20000, rtoCostMinor: 10000, cancelRate: 0, rtoRate: 0, codShare: 1 };

describe('unit economics', () => {
  it('computes contribution per placed order without RTO', () => {
    // 3,000 - 1,000 - 50 - 200 = 1,750.00
    expect(contributionPerPlacedOrder(unit, cost)).toBe(175000);
    expect(breakEvenCpa(unit, cost)).toBe(175000);
    expect(breakEvenRoas(unit, cost)).toBeCloseTo(300000 / 175000, 6);
  });
  it('charges returned parcels both legs, packaging and damaged goods', () => {
    const u = { ...unit, rtoRate: 0.2 };
    const c = { ...cost, damageRateBp: 1000 };
    // 0.8 * 175,000 - 0.2 * (20,000 + 10,000 + 5,000 + 10,000) = 140,000 - 9,000
    expect(contributionPerPlacedOrder(u, c)).toBeCloseTo(131000, 6);
  });
  it('cancelled orders carry no cost, and ad tax lowers break-even CPA', () => {
    expect(contributionPerPlacedOrder({ ...unit, cancelRate: 0.1 }, cost)).toBeCloseTo(157500, 6);
    expect(breakEvenCpa(unit, { ...cost, adTaxBp: 1600 })).toBe(Math.round(175000 / 1.16));
  });
  it('returns no break-even ROAS when the unit margin is negative', () => {
    const bad = { ...unit, cogsMinor: 400000 };
    expect(breakEvenCpa(bad, cost)).toBe(0);
    expect(breakEvenRoas(bad, cost)).toBeNull();
  });
});

describe('efficiency keeps the four ROAS views apart', () => {
  it('separates platform ROAS, MER, delivered ROAS and contribution', () => {
    const e = efficiency({ spend: 100000, adTaxBp: 1600, platformValue: 500000, netRevenue: 400000, deliveredRevenue: 300000, contribution: 150000, collected: 200000 });
    expect(e.spendWithTax).toBe(116000);
    expect(e.platformRoas).toBe(5);
    expect(e.mer).toBe(4);
    expect(e.deliveredRoas).toBe(3);
    expect(e.contributionAfterAds).toBe(34000);
    expect(e.cashAfterAds).toBe(84000);
  });
  it('returns null ratios with no spend', () => {
    const e = efficiency({ spend: 0, adTaxBp: 0, platformValue: 0, netRevenue: 10, deliveredRevenue: 0, contribution: 0, collected: 0 });
    expect(e.platformRoas).toBeNull();
    expect(e.mer).toBeNull();
  });
  it('measures platform over-claiming against de-duplicated store orders', () => {
    const o = attributionOverlap(100, [{ source: 'meta', purchases: 90 }, { source: 'google', purchases: 50 }]);
    expect(o.claimed).toBe(140);
    expect(o.overClaim).toBe(40);
    expect(o.ratio).toBeCloseTo(1.4);
  });
});

const signals: CampaignSignals = {
  spend: 1_000_000, conversions: 60, days: 14, cpa: 60000, breakEvenCpa: 150000, contributionAfterAds: 500000,
  cpaTrend: 0, ctrTrend: 0, cpmTrend: 0, cvrTrend: 0, spendTrend: 0, rtoRate: 0.1, stockCoverDays: 60, leadDays: 20,
  expectedShare: 0.1, attributionRatio: 1.1, fatiguedCreatives: 0, activeCreatives: 4,
};
const t = { minSpend: 300000, minConversions: 20, minDays: 7 };

describe('classifyCampaign', () => {
  it('needs minimum evidence', () => {
    expect(classifyCampaign({ ...signals, conversions: 5 }, t).cls).toBe('insufficient_data');
  });
  it('flags unprofitable campaigns', () => {
    expect(classifyCampaign({ ...signals, contributionAfterAds: -1 }, t).cls).toBe('unprofitable');
  });
  it('marks a profitable campaign at risk when stock runs out before replenishment', () => {
    const r = classifyCampaign({ ...signals, stockCoverDays: 8, leadDays: 20 }, t);
    expect(r.cls).toBe('at_risk');
    expect(r.recommendations.map((x) => x.action)).toContain('Confirm inventory before scaling');
  });
  it('finds scaling opportunities with evidence', () => {
    const r = classifyCampaign(signals, t);
    expect(r.cls).toBe('scaling_opportunity');
    expect(r.recommendations[0]!.evidence.length).toBeGreaterThan(0);
  });
  it('recommends COD verification on high RTO', () => {
    const r = classifyCampaign({ ...signals, rtoRate: 0.3 }, t);
    expect(r.recommendations.some((x) => x.action === 'Improve COD verification')).toBe(true);
  });
});

describe('detectFatigue', () => {
  const base = { impressions: 100000, reach: 50000, linkClicks: 2000, purchases: 40, spend: 1_000_000 };
  it('refuses to judge without evidence', () => {
    expect(detectFatigue(base, { ...base, impressions: 100 }).status).toBe('insufficient_evidence');
  });
  it('is healthy when nothing moved', () => {
    expect(detectFatigue(base, base).status).toBe('healthy');
  });
  it('confirms fatigue with a significant CTR drop and rising CPA', () => {
    const r = detectFatigue(base, { impressions: 100000, reach: 30000, linkClicks: 1200, purchases: 25, spend: 1_000_000 });
    expect(r.status).toBe('confirmed');
    expect(r.signals).toBeGreaterThanOrEqual(2);
  });
  it('downgrades to potential when spend shifted a lot between windows', () => {
    const r = detectFatigue(base, { impressions: 100000, reach: 30000, linkClicks: 1200, purchases: 25, spend: 2_000_000 });
    expect(r.status).toBe('potential');
    expect(r.caveats.join(' ')).toMatch(/Spend changed/);
  });
});

describe('evaluateExperiment', () => {
  const v = (id: string, isControl: boolean, sessions: number, conversions: number): VariantResult => ({ id, name: id, isControl, impressions: 0, clicks: 0, sessions, conversions, spend: 100000, revenue: 0 });
  const opts = { metric: 'cvr', minConversions: 30, confidence: 0.95, design: 'controlled' as const };
  it('is inconclusive below the minimum sample', () => {
    expect(evaluateExperiment([v('A', true, 1000, 10), v('B', false, 1000, 20)], opts).result).toBe('inconclusive');
  });
  it('declares a winner only when significant', () => {
    const r = evaluateExperiment([v('A', true, 5000, 100), v('B', false, 5000, 160)], opts);
    expect(r.result).toBe('winner');
    expect('winnerId' in r && r.winnerId).toBe('B');
  });
  it('reports no difference when the gap is noise', () => {
    expect(evaluateExperiment([v('A', true, 5000, 100), v('B', false, 5000, 104)], opts).result).toBe('no_difference');
  });
  it('labels observational comparisons', () => {
    const r = evaluateExperiment([v('A', true, 5000, 100), v('B', false, 5000, 160)], { ...opts, design: 'observational' });
    expect(r.summary).toMatch(/correlation, not proven causation/);
  });
});

const sim: SimInputs = {
  currentDailySpend: 100000, newDailySpend: 200000, currentCpa: 50000, aovMinor: 300000, units: 1, cogsPerUnit: 100000, packagingMinor: 5000,
  courierMinor: 20000, rtoCostMinor: 10000, rtoRate: 0.2, cancelRate: 0.05, damageRateBp: 1000, adTaxBp: 1600, paymentFeeBp: 0, codFeeBp: 0,
  codShare: 1, dailyOpex: 10000, available: 50, arrivals: [], workingCapital: 1_000_000, codLagDays: 7, horizonDays: 30,
};
describe('scaling simulator', () => {
  it('applies diminishing returns by scenario', () => {
    const c = simulate(sim, 'conservative'), b = simulate(sim, 'base'), o = simulate(sim, 'optimistic');
    expect(c.cpa).toBeGreaterThan(b.cpa);
    expect(b.cpa).toBeGreaterThan(o.cpa);
    expect(c.contribution).toBeLessThan(o.contribution);
  });
  it('is deterministic and finds the stockout day', () => {
    const a = simulate(sim, 'base');
    expect(simulate(sim, 'base')).toEqual(a);
    expect(a.stockoutDay).not.toBeNull();
    expect(simulate({ ...sim, available: 100000 }, 'base').stockoutDay).toBeNull();
  });
  it('reports extra working capital when cash runs short', () => {
    expect(simulate({ ...sim, workingCapital: 0 }, 'base').additionalWorkingCapital).toBeGreaterThan(0);
  });
});

const ready: ReadinessInputs = {
  conversions: 100, dataDays: 30, minConversions: 20, contributionAfterAds: 500000, contributionMargin: 0.25, cpa: 50000, breakEvenCpa: 150000,
  available: 5000, dailyUnitsAtScale: 50, nextArrivalDays: 10, incoming: 1000, leadDays: 20, productionCapacityPerDay: 100,
  workingCapital: 5_000_000, cashNeedAtScale: 1_000_000, outstandingCod: 200000, deliveryRate: 0.85, rtoRate: 0.15, newCreativesLast14: 4, dataReliability: 'high',
};
describe('scalingReadiness', () => {
  it('is ready when every check passes', () => {
    expect(scalingReadiness(ready).status).toBe('ready_to_scale');
  });
  it('needs history first', () => {
    expect(scalingReadiness({ ...ready, dataDays: 5 }).status).toBe('insufficient_data');
  });
  it('blocks on inventory and cash', () => {
    expect(scalingReadiness({ ...ready, available: 200, nextArrivalDays: 30 }).status).toBe('inventory_constraint');
    expect(scalingReadiness({ ...ready, cashNeedAtScale: 9_000_000 }).status).toBe('cash_flow_constraint');
  });
  it('optimizes first when CPA is above break-even', () => {
    expect(scalingReadiness({ ...ready, cpa: 200000 }).status).toBe('optimize_first');
  });
  it('formats money in check details with the given formatter', () => {
    const r = scalingReadiness(ready, (m) => `Rs ${m / 100}`);
    expect(r.checks.find((c) => c.key === 'cash')!.detail).toContain('Rs 10000');
  });
});

describe('scores, funnel and windows', () => {
  it('scores CRO ideas between 0 and 100', () => {
    expect(croScore({ impact: 5, evidence: 5, confidence: 5, effort: 1, risk: 1 })).toBe(100);
    expect(croScore({ impact: 1, evidence: 1, confidence: 1, effort: 5, risk: 5 })).toBeLessThan(5);
  });
  it('needs half the weight known for a health score', () => {
    expect(healthScore([{ key: 'a', label: 'a', score: 80, weight: 1, detail: '' }, { key: 'b', label: 'b', score: null, weight: 3, detail: '' }]).status).toBe('insufficient_data');
    expect(healthScore([{ key: 'a', label: 'a', score: 80, weight: 1, detail: '' }]).status).toBe('healthy');
  });
  it('computes funnel drop-off', () => {
    const s = funnelSteps({ sessions: 1000, productViews: 500, addToCart: 100, beginCheckout: 50, purchases: 20 });
    expect(s[1]!.dropOff).toBeCloseTo(0.5);
    expect(s[4]!.fromTop).toBeCloseTo(0.02);
  });
  it('compares completed days only', () => {
    const w = comparisonWindows('2026-03-31');
    expect(w.yesterday).toEqual({ from: '2026-03-30', to: '2026-03-30' });
    expect(w.last7).toEqual({ from: '2026-03-24', to: '2026-03-30' });
    expect(w.prevMonthToDate).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
});

describe('UTM builder protects personal data', () => {
  it('builds slugged https links', () => {
    expect(buildUtmUrl({ baseUrl: 'https://shop.example/p', source: 'Meta', medium: 'Paid Social', campaign: 'Winter Sale' }))
      .toBe('https://shop.example/p?utm_source=meta&utm_medium=paid_social&utm_campaign=winter_sale');
  });
  it('refuses http and personal data', () => {
    expect(() => buildUtmUrl({ baseUrl: 'http://shop.example', source: 'a', medium: 'b', campaign: 'c' })).toThrow(/https/);
    expect(() => buildUtmUrl({ baseUrl: 'https://shop.example', source: 'a', medium: 'b', campaign: 'jane@example.com' })).toThrow(/personal/);
    expect(() => buildUtmUrl({ baseUrl: 'https://shop.example?phone=1', source: 'a', medium: 'b', campaign: 'c' })).toThrow(/personal/);
    expect(containsPii('+92 300 1234567')).toBe(true);
    expect(containsPii('winter_sale_2026')).toBe(false);
  });
});

describe('Meta normalization', () => {
  it('rounds amounts on the string, half up', () => {
    expect(roundDecimal('1234.565', 'PKR')).toBe('1234.57');
    expect(roundDecimal('0.999', 'USD')).toBe('1.00');
    expect(roundDecimal('0.049', 'USD')).toBe('0.05');
    expect(roundDecimal('12.5', 'JPY')).toBe('13');
    expect(roundDecimal('10', 'USD')).toBe('10');
    expect(() => roundDecimal('1e5', 'USD')).toThrow();
  });
  it('counts purchases from exactly one action type', () => {
    const n = normalizeInsight({
      date_start: '2026-03-01', date_stop: '2026-03-01', campaign_id: '1', spend: '1500.256', impressions: '1000', clicks: '30', inline_link_clicks: '20',
      actions: [{ action_type: 'purchase', value: '4' }, { action_type: 'omni_purchase', value: '5' }, { action_type: 'offsite_conversion.fb_pixel_purchase', value: '4' }],
      action_values: [{ action_type: 'purchase', value: '9000' }, { action_type: 'omni_purchase', value: '11000.50' }],
    } as never, 'PKR');
    expect(n.purchases).toBe(5);
    expect(n.purchaseValueMinor).toBe(1100050);
    expect(n.spendMinor).toBe(150026);
    expect(n.reach).toBeNull();
    expect(n.landingPageViews).toBeNull();
  });
  it('validates ad account ids', () => {
    expect(normalizeActId('1234567890')).toBe('act_1234567890');
    expect(normalizeActId('act_1234567890')).toBe('act_1234567890');
    expect(() => normalizeActId('act_abc')).toThrow();
  });
});

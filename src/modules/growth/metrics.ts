/**
 * Madvert Growth: deterministic marketing calculations. Pure functions only (no database, no AI), so every number
 * on the dashboards can be reproduced and unit-tested. Formulas are documented in docs/marketing/MARKETING_METRICS.md.
 *
 * Money is integer minor units. Ratios are plain numbers (2.5 = 2.5x, 0.25 = 25 %). Forecasts may use floats and are
 * always rounded to whole minor units at the end.
 */

export const safeDiv = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const round = (n: number) => Math.round(n);
export const pctChange = (now: number | null, before: number | null): number | null =>
  now === null || before === null || before === 0 ? null : (now - before) / Math.abs(before);

// ---------------------------------------------------------------------------
// Unit economics and break-even
// ---------------------------------------------------------------------------
export interface CostModel {
  adTaxBp: number;            // tax charged on top of ad spend, basis points
  paymentFeeBp: number;       // prepaid orders
  codFeeBp: number;           // COD handling on collected cash
  damageRateBp: number;       // share of returned goods that cannot be resold
}
export interface UnitInputs {
  aovMinor: number;           // net revenue per order (after discounts, before shipping charged)
  shippingChargedMinor: number;
  cogsMinor: number;          // product cost per order (Profit product costs)
  packagingMinor: number;
  courierMinor: number;       // forward delivery charge per shipped order
  rtoCostMinor: number;       // extra charge when a parcel returns
  cancelRate: number;         // placed orders cancelled before dispatch (no cost)
  rtoRate: number;            // of dispatched orders
  codShare: number;           // share of orders paid on delivery
}

/** Expected contribution per PLACED order before any advertising. */
export function contributionPerPlacedOrder(u: UnitInputs, c: CostModel): number {
  const shipped = 1 - u.cancelRate;
  const delivered = shipped * (1 - u.rtoRate);
  const returned = shipped * u.rtoRate;
  const revenue = u.aovMinor + u.shippingChargedMinor;
  const fees = revenue * (u.codShare * c.codFeeBp + (1 - u.codShare) * c.paymentFeeBp) / 10_000;
  const deliveredMargin = revenue - u.cogsMinor - u.packagingMinor - u.courierMinor - fees;
  // A returned parcel costs both legs, the packaging, and the goods that come back damaged.
  const returnLoss = u.courierMinor + u.rtoCostMinor + u.packagingMinor + u.cogsMinor * c.damageRateBp / 10_000;
  return delivered * deliveredMargin - returned * returnLoss;
}

/** Highest ad cost per placed order (excluding ad tax) at which an order still breaks even. */
export function breakEvenCpa(u: UnitInputs, c: CostModel): number | null {
  const contrib = contributionPerPlacedOrder(u, c);
  if (contrib <= 0) return 0;
  return round(contrib / (1 + c.adTaxBp / 10_000));
}
/** Platform-style ROAS (placed revenue / ad spend) needed to break even. */
export function breakEvenRoas(u: UnitInputs, c: CostModel): number | null {
  const be = breakEvenCpa(u, c);
  if (be === null) return null;
  if (be === 0) return null; // no ROAS can rescue a negative unit margin
  return u.aovMinor / be;
}

// ---------------------------------------------------------------------------
// Order-level profitability (realized vs expected)
// ---------------------------------------------------------------------------
export type OrderStatus = 'cancelled' | 'in_transit' | 'delivered' | 'rto';
export interface OrderFact {
  day: string; status: OrderStatus; netMinor: number; shippingChargedMinor: number; cogsMinor: number | null;
  packagingMinor: number; courierMinor: number; rtoCostMinor: number; refundMinor: number; collectedMinor: number; isCod: boolean;
  channel: string; campaignId: string | null; creativeId: string | null; productSku: string; isNewCustomer: boolean; customerKey: string; market: string; qty: number;
}
export interface OrderEconomics { revenue: number; costs: number; contribution: number; expected: boolean; costMissing: boolean }

/**
 * Contribution of one order before advertising. Delivered and returned orders are realized; orders still in transit are
 * valued at the expected delivery rate (and flagged `expected`), so recent campaigns are not overstated.
 */
export function orderEconomics(o: OrderFact, c: CostModel, expectedDeliveryRate: number): OrderEconomics {
  const cogs = o.cogsMinor ?? 0;
  const revenue = o.netMinor + o.shippingChargedMinor - o.refundMinor;
  const fees = revenue * (o.isCod ? c.codFeeBp : c.paymentFeeBp) / 10_000;
  const deliveredCost = cogs + o.packagingMinor + o.courierMinor + fees;
  const rtoCost = o.courierMinor + o.rtoCostMinor + o.packagingMinor + cogs * c.damageRateBp / 10_000;
  switch (o.status) {
    case 'cancelled': return { revenue: 0, costs: 0, contribution: 0, expected: false, costMissing: false };
    case 'delivered': return { revenue, costs: round(deliveredCost), contribution: round(revenue - deliveredCost), expected: false, costMissing: o.cogsMinor === null };
    case 'rto': return { revenue: 0, costs: round(rtoCost), contribution: -round(rtoCost), expected: false, costMissing: o.cogsMinor === null };
    case 'in_transit': {
      const d = expectedDeliveryRate;
      const contribution = d * (revenue - deliveredCost) - (1 - d) * rtoCost;
      return { revenue: round(d * revenue), costs: round(d * revenue - contribution), contribution: round(contribution), expected: true, costMissing: o.cogsMinor === null };
    }
  }
}

export interface CommerceSummary {
  placedOrders: number; cancelledOrders: number; shippedOrders: number; deliveredOrders: number; rtoOrders: number; inTransitOrders: number;
  netRevenue: number; deliveredRevenue: number; collectedCash: number; cogsDelivered: number; courierCosts: number; rtoCosts: number;
  contribution: number; expectedContributionShare: number; costMissingOrders: number;
  newCustomers: number; returningOrders: number; aov: number | null; rtoRate: number | null; deliveryRate: number | null; units: number;
}
export function summarizeOrders(orders: OrderFact[], c: CostModel, expectedDeliveryRate: number): CommerceSummary {
  const s: CommerceSummary = { placedOrders: 0, cancelledOrders: 0, shippedOrders: 0, deliveredOrders: 0, rtoOrders: 0, inTransitOrders: 0, netRevenue: 0, deliveredRevenue: 0,
    collectedCash: 0, cogsDelivered: 0, courierCosts: 0, rtoCosts: 0, contribution: 0, expectedContributionShare: 0, costMissingOrders: 0, newCustomers: 0, returningOrders: 0, aov: null, rtoRate: null, deliveryRate: null, units: 0 };
  let expectedAbs = 0, totalAbs = 0;
  const newKeys = new Set<string>();
  for (const o of orders) {
    s.placedOrders++;
    if (o.status === 'cancelled') { s.cancelledOrders++; continue; }
    s.shippedOrders++; s.units += o.qty;
    s.netRevenue += o.netMinor;
    s.collectedCash += o.collectedMinor;
    if (o.isNewCustomer) newKeys.add(o.customerKey); else s.returningOrders++;
    const e = orderEconomics(o, c, expectedDeliveryRate);
    s.contribution += e.contribution;
    totalAbs += Math.abs(e.contribution); if (e.expected) expectedAbs += Math.abs(e.contribution);
    if (e.costMissing) s.costMissingOrders++;
    if (o.status === 'delivered') { s.deliveredOrders++; s.deliveredRevenue += o.netMinor - o.refundMinor; s.cogsDelivered += o.cogsMinor ?? 0; s.courierCosts += o.courierMinor; }
    if (o.status === 'rto') { s.rtoOrders++; s.courierCosts += o.courierMinor; s.rtoCosts += o.rtoCostMinor; }
    if (o.status === 'in_transit') s.inTransitOrders++;
  }
  s.newCustomers = newKeys.size;
  const nonCancelled = s.placedOrders - s.cancelledOrders;
  s.aov = nonCancelled ? round(s.netRevenue / nonCancelled) : null;
  const resolved = s.deliveredOrders + s.rtoOrders;
  s.rtoRate = safeDiv(s.rtoOrders, resolved);
  s.deliveryRate = safeDiv(s.deliveredOrders, resolved);
  s.expectedContributionShare = totalAbs ? expectedAbs / totalAbs : 0;
  return s;
}

// ---------------------------------------------------------------------------
// Advertising aggregates
// ---------------------------------------------------------------------------
export interface AdTotals {
  spend: number; impressions: number; reach: number | null; clicks: number; linkClicks: number; lpv: number; atc: number; ic: number;
  purchases: number; purchaseValue: number; videoPlays: number; videoP25: number; videoP100: number;
}
export const emptyAd = (): AdTotals => ({ spend: 0, impressions: 0, reach: null, clicks: 0, linkClicks: 0, lpv: 0, atc: 0, ic: 0, purchases: 0, purchaseValue: 0, videoPlays: 0, videoP25: 0, videoP100: 0 });
export function addAd(a: AdTotals, r: Partial<AdTotals>): AdTotals {
  return { spend: a.spend + (r.spend ?? 0), impressions: a.impressions + (r.impressions ?? 0), reach: r.reach === null || r.reach === undefined ? a.reach : (a.reach ?? 0) + r.reach,
    clicks: a.clicks + (r.clicks ?? 0), linkClicks: a.linkClicks + (r.linkClicks ?? 0), lpv: a.lpv + (r.lpv ?? 0), atc: a.atc + (r.atc ?? 0), ic: a.ic + (r.ic ?? 0),
    purchases: a.purchases + (r.purchases ?? 0), purchaseValue: a.purchaseValue + (r.purchaseValue ?? 0), videoPlays: a.videoPlays + (r.videoPlays ?? 0),
    videoP25: a.videoP25 + (r.videoP25 ?? 0), videoP100: a.videoP100 + (r.videoP100 ?? 0) };
}
export function adRatios(a: AdTotals) {
  return {
    cpm: a.impressions ? round(a.spend * 1000 / a.impressions) : null,
    cpc: a.linkClicks ? round(a.spend / a.linkClicks) : null,
    ctr: safeDiv(a.linkClicks, a.impressions),
    // Summed daily reach over-counts people; frequency from summed reach is a lower-bound indicator, labelled as such.
    frequency: a.reach ? a.impressions / a.reach : null,
    cpp: a.purchases ? round(a.spend / a.purchases) : null,
    roas: safeDiv(a.purchaseValue, a.spend),
    cvr: safeDiv(a.purchases, a.linkClicks),
    hookRate: safeDiv(a.videoP25, a.impressions),
  };
}

// ---------------------------------------------------------------------------
// The four ROAS views that must never be confused
// ---------------------------------------------------------------------------
export function efficiency(x: { spend: number; adTaxBp: number; platformValue: number; netRevenue: number; deliveredRevenue: number; contribution: number; collected: number }) {
  const spendWithTax = round(x.spend * (1 + x.adTaxBp / 10_000));
  return {
    spendWithTax,
    platformRoas: safeDiv(x.platformValue, x.spend),        // what Meta/Google say
    mer: safeDiv(x.netRevenue, x.spend),                    // store revenue / ad spend (blended)
    deliveredRoas: safeDiv(x.deliveredRevenue, x.spend),    // only orders that reached the customer
    contributionAfterAds: x.contribution - spendWithTax,   // after product, logistics, fees and ads
    cashAfterAds: x.collected - spendWithTax,               // collected cash minus ad cash out (period view)
  };
}

// ---------------------------------------------------------------------------
// Attribution overlap: platform claims vs de-duplicated store orders
// ---------------------------------------------------------------------------
export function attributionOverlap(storeOrders: number, claims: { source: string; purchases: number }[]) {
  const claimed = claims.reduce((s, c) => s + c.purchases, 0);
  const overClaim = Math.max(0, claimed - storeOrders);
  return { claimed, storeOrders, overClaim, overClaimRate: safeDiv(overClaim, storeOrders), ratio: safeDiv(claimed, storeOrders) };
}

// ---------------------------------------------------------------------------
// Campaign classification
// ---------------------------------------------------------------------------
export type CampaignClass = 'healthy' | 'scaling_opportunity' | 'needs_optimization' | 'unprofitable' | 'insufficient_data' | 'at_risk';
export interface Thresholds { minSpend: number; minConversions: number; minDays: number; targetCpa?: number | null }
export interface CampaignSignals {
  spend: number; conversions: number; days: number; cpa: number | null; breakEvenCpa: number | null; contributionAfterAds: number | null;
  cpaTrend: number | null; ctrTrend: number | null; cpmTrend: number | null; cvrTrend: number | null; spendTrend: number | null;
  rtoRate: number | null; stockCoverDays: number | null; leadDays: number | null; stockShort?: boolean | null; expectedShare: number; attributionRatio: number | null;
  fatiguedCreatives: number; activeCreatives: number;
}
export interface Recommendation { action: string; why: string; evidence: string[]; priority: 'high' | 'medium' | 'low' }
const pct = (n: number | null) => (n === null ? 'n/a' : `${n >= 0 ? '+' : ''}${Math.round(n * 100)}%`);

export function classifyCampaign(s: CampaignSignals, t: Thresholds): { cls: CampaignClass; reasons: string[]; recommendations: Recommendation[] } {
  const reasons: string[] = []; const recs: Recommendation[] = [];
  const minEvidence = s.spend >= t.minSpend && s.conversions >= t.minConversions && s.days >= t.minDays;
  if (!minEvidence) {
    reasons.push(`Below minimum evidence: spend ${s.spend >= t.minSpend ? 'ok' : 'low'}, ${s.conversions}/${t.minConversions} conversions, ${s.days}/${t.minDays} days.`);
    recs.push({ action: 'Continue monitoring', why: 'Not enough data to judge this campaign reliably.', evidence: reasons.slice(), priority: 'low' });
    return { cls: 'insufficient_data', reasons, recommendations: recs };
  }
  const stockShort = s.stockShort ?? (s.stockCoverDays !== null && s.leadDays !== null && s.stockCoverDays < s.leadDays);
  const be = s.breakEvenCpa;
  let cls: CampaignClass;
  if (s.contributionAfterAds !== null && s.contributionAfterAds < 0) {
    cls = 'unprofitable';
    reasons.push(`Contribution after advertising is negative.`);
  } else if ((s.cpaTrend !== null && s.cpaTrend >= 0.2) || (be && s.cpa !== null && s.cpa > be * 0.9) || stockShort) {
    cls = 'at_risk';
    if (s.cpaTrend !== null && s.cpaTrend >= 0.2) reasons.push(`CPA rose ${pct(s.cpaTrend)} versus the previous period.`);
    if (be && s.cpa !== null && s.cpa > be * 0.9) reasons.push(`CPA is within 10% of break-even CPA.`);
    if (stockShort) reasons.push(`Stock covers about ${Math.floor(s.stockCoverDays ?? 0)} days and runs out before the next replenishment (${s.leadDays ?? '?'}-day lead time).`);
  } else if ((t.targetCpa && s.cpa !== null && s.cpa > t.targetCpa) || (s.ctrTrend !== null && s.ctrTrend <= -0.2) || (s.cvrTrend !== null && s.cvrTrend <= -0.2)) {
    cls = 'needs_optimization';
    if (t.targetCpa && s.cpa !== null && s.cpa > t.targetCpa) reasons.push('CPA is above target (but below break-even).');
    if (s.ctrTrend !== null && s.ctrTrend <= -0.2) reasons.push(`Link CTR fell ${pct(s.ctrTrend)}.`);
    if (s.cvrTrend !== null && s.cvrTrend <= -0.2) reasons.push(`Conversion rate fell ${pct(s.cvrTrend)}.`);
  } else if (be && s.cpa !== null && s.cpa <= be * 0.7 && (s.cpaTrend === null || s.cpaTrend <= 0.05) && s.conversions >= t.minConversions * 2) {
    cls = 'scaling_opportunity';
    reasons.push(`CPA is ${Math.round((1 - s.cpa / be) * 100)}% below break-even with a stable trend.`);
  } else {
    cls = 'healthy';
    reasons.push('Profitable after advertising with no deteriorating signal.');
  }
  // Recommendations, each with its evidence.
  if (s.cpmTrend !== null && s.cpmTrend >= 0.25) recs.push({ action: 'Investigate rising CPM', why: 'Auction cost per 1,000 impressions rose sharply; audience saturation or seasonal competition are possible causes.', evidence: [`CPM ${pct(s.cpmTrend)}`], priority: 'medium' });
  if (s.ctrTrend !== null && s.ctrTrend <= -0.2) recs.push({ action: s.fatiguedCreatives ? 'Test new creative' : 'Investigate declining CTR', why: s.fatiguedCreatives ? `${s.fatiguedCreatives} of ${s.activeCreatives} creatives show fatigue signals.` : 'Fewer people click; review hooks and audience fit.', evidence: [`Link CTR ${pct(s.ctrTrend)}`], priority: 'high' });
  if (s.cvrTrend !== null && s.cvrTrend <= -0.2) recs.push({ action: 'Investigate conversion decline', why: 'Clicks convert less often; check the landing page, offer and checkout before changing ads.', evidence: [`Conversion rate ${pct(s.cvrTrend)}`], priority: 'high' });
  if (s.rtoRate !== null && s.rtoRate >= 0.25) recs.push({ action: 'Improve COD verification', why: 'Returned parcels cost both delivery legs and make reported ROAS misleading.', evidence: [`RTO rate ${Math.round(s.rtoRate * 100)}%`], priority: 'high' });
  if (cls === 'unprofitable' && (s.rtoRate === null || s.rtoRate < 0.25)) recs.push({ action: 'Review offer and pricing', why: 'The campaign loses money after product, logistics and ad costs.', evidence: reasons.slice(), priority: 'high' });
  if (cls === 'scaling_opportunity') recs.push(stockShort || s.stockCoverDays === null
    ? { action: 'Confirm inventory before scaling', why: s.stockCoverDays === null ? 'No stock data for this product.' : 'Stock would run out before replenishment.', evidence: reasons.slice(), priority: 'high' }
    : { action: 'Consider a controlled budget increase (10-20%)', why: 'Margin of safety against break-even CPA is large. Check scaling readiness first.', evidence: reasons.slice(), priority: 'medium' });
  if (stockShort && cls !== 'scaling_opportunity') recs.push({ action: 'Confirm inventory before scaling', why: 'Stock would run out before replenishment arrives.', evidence: [`Cover ${Math.floor(s.stockCoverDays!)} days vs lead time ${s.leadDays} days`], priority: 'high' });
  if (s.attributionRatio !== null && s.attributionRatio > 1.4) recs.push({ action: 'Treat platform ROAS with caution', why: 'The platform claims far more purchases than store orders attributed to it.', evidence: [`Claimed/store ratio ${s.attributionRatio.toFixed(2)}`], priority: 'low' });
  if (s.expectedShare > 0.4) recs.push({ action: 'Wait for deliveries before judging', why: 'Much of the result depends on parcels still in transit (valued at the expected delivery rate).', evidence: [`${Math.round(s.expectedShare * 100)}% of contribution is expected, not realized`], priority: 'low' });
  if (!recs.length) recs.push({ action: 'Continue monitoring', why: 'No action needed now.', evidence: reasons.slice(), priority: 'low' });
  return { cls, reasons, recommendations: recs };
}

// ---------------------------------------------------------------------------
// Statistics: two-proportion z-test (CTR, conversion rate)
// ---------------------------------------------------------------------------
function erf(x: number) { // Abramowitz-Stegun 7.1.26
  const s = Math.sign(x); x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return s * y;
}
export const normalCdf = (z: number) => 0.5 * (1 + erf(z / Math.SQRT2));
/** Two-sided p-value for the difference between two proportions. Null when either sample is empty. */
export function twoProportionP(x1: number, n1: number, x2: number, n2: number): number | null {
  if (n1 <= 0 || n2 <= 0) return null;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (se === 0) return 1;
  const z = (x1 / n1 - x2 / n2) / se;
  return 2 * (1 - normalCdf(Math.abs(z)));
}

// ---------------------------------------------------------------------------
// Creative fatigue
// ---------------------------------------------------------------------------
export type FatigueStatus = 'healthy' | 'potential' | 'confirmed' | 'insufficient_evidence';
export interface FatigueRules { minImpressions: number; minSpend: number; minConversions: number; ctrDrop: number; cpaRise: number; freqRise: number; cvrDrop: number; maxSpendShift: number }
export const DEFAULT_FATIGUE: FatigueRules = { minImpressions: 5000, minSpend: 300000, minConversions: 10, ctrDrop: 0.2, cpaRise: 0.25, freqRise: 0.2, cvrDrop: 0.2, maxSpendShift: 0.6 };
export interface Window { impressions: number; reach: number | null; linkClicks: number; purchases: number; spend: number }

/**
 * Compares a recent window with a baseline window of the same creative. Age alone never marks fatigue. A large change in
 * spend between windows (delivery change) or a CTR change that is not statistically significant downgrades the result.
 */
export function detectFatigue(base: Window, recent: Window, r: FatigueRules = DEFAULT_FATIGUE) {
  const evidence: string[] = []; const caveats: string[] = [];
  if (base.impressions < r.minImpressions || recent.impressions < r.minImpressions || base.spend < r.minSpend || recent.spend < r.minSpend)
    return { status: 'insufficient_evidence' as FatigueStatus, signals: 0, evidence: ['Not enough impressions or spend in one of the windows.'], caveats };
  const ctrB = base.linkClicks / base.impressions, ctrR = recent.linkClicks / recent.impressions;
  const ctrChange = (ctrR - ctrB) / ctrB;
  const ctrP = twoProportionP(recent.linkClicks, recent.impressions, base.linkClicks, base.impressions);
  const freqB = base.reach ? base.impressions / base.reach : null, freqR = recent.reach ? recent.impressions / recent.reach : null;
  const freqChange = freqB && freqR ? (freqR - freqB) / freqB : null;
  const convOk = base.purchases >= r.minConversions && recent.purchases >= r.minConversions;
  const cpaChange = convOk ? (recent.spend / recent.purchases - base.spend / base.purchases) / (base.spend / base.purchases) : null;
  const cvrChange = convOk && base.linkClicks && recent.linkClicks ? (recent.purchases / recent.linkClicks - base.purchases / base.linkClicks) / (base.purchases / base.linkClicks) : null;
  let signals = 0;
  if (ctrChange <= -r.ctrDrop) { signals++; evidence.push(`Link CTR ${pct(ctrChange)}${ctrP !== null ? ` (p=${ctrP.toFixed(3)})` : ''}`); }
  if (freqChange !== null && freqChange >= r.freqRise) { signals++; evidence.push(`Frequency ${pct(freqChange)}`); }
  if (cpaChange !== null && cpaChange >= r.cpaRise) { signals++; evidence.push(`CPA ${pct(cpaChange)}`); }
  if (cvrChange !== null && cvrChange <= -r.cvrDrop) { signals++; evidence.push(`Conversion rate ${pct(cvrChange)}`); }
  if (!convOk) caveats.push('Too few conversions to compare CPA and conversion rate.');
  const spendShift = Math.abs(recent.spend - base.spend) / base.spend;
  if (spendShift > r.maxSpendShift) caveats.push(`Spend changed ${pct((recent.spend - base.spend) / base.spend)} between windows; delivery changes can explain part of the shift.`);
  const ctrSignificant = ctrP !== null && ctrP < 0.05 && ctrChange <= -r.ctrDrop;
  let status: FatigueStatus = signals === 0 ? 'healthy' : 'potential';
  if (signals >= 2 && ctrSignificant && (cpaChange === null ? false : cpaChange >= r.cpaRise) && spendShift <= r.maxSpendShift) status = 'confirmed';
  return { status, signals, evidence, caveats, ctrChange, freqChange, cpaChange, cvrChange };
}

// ---------------------------------------------------------------------------
// Experiments
// ---------------------------------------------------------------------------
export interface VariantResult { id: string; name: string; isControl: boolean; impressions: number; clicks: number; sessions: number; conversions: number; spend: number; revenue: number }
export function evaluateExperiment(vs: VariantResult[], o: { metric: string; minConversions: number; confidence: number; design: 'controlled' | 'observational' }) {
  const control = vs.find((v) => v.isControl) ?? vs[0];
  if (!control || vs.length < 2) return { result: 'inconclusive' as const, summary: 'Needs at least two variants.', rows: [] };
  const usesCtr = o.metric === 'ctr' || o.metric === 'hook_rate';
  const denom = (v: VariantResult) => (usesCtr ? v.impressions : v.sessions || v.clicks);
  const num = (v: VariantResult) => (usesCtr ? v.clicks : v.conversions);
  const rows = vs.map((v) => {
    const rate = safeDiv(num(v), denom(v));
    const p = v === control ? null : twoProportionP(num(v), denom(v), num(control), denom(control));
    return { id: v.id, name: v.name, isControl: v === control, rate, cpa: v.conversions ? round(v.spend / v.conversions) : null, roas: safeDiv(v.revenue, v.spend), p,
      lift: rate !== null && safeDiv(num(control), denom(control)) ? rate / (num(control) / denom(control)) - 1 : null, enough: v.conversions >= o.minConversions };
  });
  const alpha = 1 - o.confidence;
  const challengers = rows.filter((r) => !r.isControl);
  if (rows.some((r) => !r.enough)) return { result: 'inconclusive' as const, summary: `Every variant needs at least ${o.minConversions} conversions before a decision.`, rows };
  const sig = challengers.filter((r) => r.p !== null && r.p < alpha);
  const label = o.design === 'observational' ? ' Observational comparison: a difference shows correlation, not proven causation.' : '';
  if (!sig.length) return { result: 'no_difference' as const, summary: `No variant differs from control at ${Math.round(o.confidence * 100)}% confidence.${label}`, rows };
  const best = sig.sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0))[0]!;
  if ((best.lift ?? 0) > 0) return { result: 'winner' as const, winnerId: best.id, summary: `${best.name} beats control by ${pct(best.lift)} (p=${best.p!.toFixed(3)}).${label}`, rows };
  return { result: 'loser' as const, summary: `Challengers perform worse than control.${label}`, rows };
}

// ---------------------------------------------------------------------------
// Scaling simulator
// ---------------------------------------------------------------------------
export interface SimInputs {
  currentDailySpend: number; newDailySpend: number; currentCpa: number; // per placed order, minor
  cpaChangePct?: number; cvrChangePct?: number; aovMinor: number; aovChangePct?: number; units: number; // units per order
  cogsPerUnit: number; packagingMinor: number; courierMinor: number; rtoCostMinor: number; rtoRate: number; cancelRate: number;
  damageRateBp: number; adTaxBp: number; paymentFeeBp: number; codFeeBp: number; codShare: number; dailyOpex: number;
  available: number; arrivals: { day: number; qty: number }[]; workingCapital: number; codLagDays: number; horizonDays: number;
  newMarketCpaFactor?: number; repeatUpliftPct?: number;
}
/** Diminishing returns: CPA grows with budget^elasticity. The three scenarios differ only in the elasticity. */
export const SCENARIOS = { conservative: 0.35, base: 0.2, optimistic: 0.1 } as const;
export type Scenario = keyof typeof SCENARIOS;

export function simulate(i: SimInputs, scenario: Scenario) {
  const e = SCENARIOS[scenario];
  const scale = i.currentDailySpend > 0 ? Math.max(i.newDailySpend / i.currentDailySpend, 0.01) : 1;
  const cvrFactor = 1 + (i.cvrChangePct ?? 0) / 100;
  const cpa = i.currentCpa * Math.pow(scale, e) * (1 + (i.cpaChangePct ?? 0) / 100) / cvrFactor * (i.newMarketCpaFactor ?? 1);
  const aov = i.aovMinor * (1 + (i.aovChangePct ?? 0) / 100);
  const placedPerDay = cpa > 0 ? (i.newDailySpend / cpa) * (1 + (i.repeatUpliftPct ?? 0) / 100) : 0;
  const unit: UnitInputs = { aovMinor: aov, shippingChargedMinor: 0, cogsMinor: i.cogsPerUnit * i.units, packagingMinor: i.packagingMinor, courierMinor: i.courierMinor, rtoCostMinor: i.rtoCostMinor, cancelRate: i.cancelRate, rtoRate: i.rtoRate, codShare: i.codShare };
  const cm: CostModel = { adTaxBp: i.adTaxBp, paymentFeeBp: i.paymentFeeBp, codFeeBp: i.codFeeBp, damageRateBp: i.damageRateBp };
  const contribPerOrder = contributionPerPlacedOrder(unit, cm);
  const H = i.horizonDays;
  const placed = placedPerDay * H;
  const delivered = placed * (1 - i.cancelRate) * (1 - i.rtoRate);
  const revenue = delivered * aov;
  const adCash = i.newDailySpend * (1 + i.adTaxBp / 10_000) * H;
  const contribution = contribPerOrder * placed - adCash;
  const operating = contribution - i.dailyOpex * H;
  // Inventory: units leave on dispatch; returned parcels come back resaleable except damaged ones, ~10 days later.
  const unitsPerDay = placedPerDay * (1 - i.cancelRate) * i.units;
  let stock = i.available; let stockoutDay: number | null = null;
  for (let d = 1; d <= H; d++) {
    for (const a of i.arrivals) if (a.day === d) stock += a.qty;
    stock -= unitsPerDay;
    if (d > 10) stock += unitsPerDay * i.rtoRate * (1 - i.damageRateBp / 10_000);
    if (stock < 0 && stockoutDay === null) stockoutDay = d;
  }
  // Cash: ads and product costs go out daily; COD cash comes back after the settlement lag.
  let cash = 0, minCash = 0;
  const dailyIn = (contribPerOrder + (i.cogsPerUnit * i.units + i.packagingMinor + i.courierMinor) * (1 - i.cancelRate)) * placedPerDay;
  const dailyOut = i.newDailySpend * (1 + i.adTaxBp / 10_000) + (i.cogsPerUnit * i.units + i.packagingMinor + i.courierMinor) * (1 - i.cancelRate) * placedPerDay + i.dailyOpex;
  for (let d = 1; d <= H; d++) { cash -= dailyOut; if (d > i.codLagDays) cash += dailyIn; minCash = Math.min(minCash, cash); }
  const cashNeed = -minCash;
  return {
    scenario, cpa: round(cpa), placedPerDay, placed: round(placed), delivered: round(delivered), revenue: round(revenue), adCash: round(adCash),
    contribution: round(contribution), operatingProfit: round(operating), unitsRequired: Math.ceil(unitsPerDay * H), stockoutDay,
    cashNeed: round(cashNeed), additionalWorkingCapital: Math.max(0, round(cashNeed - i.workingCapital)), contributionPerOrderBeforeAds: round(contribPerOrder),
  };
}

// ---------------------------------------------------------------------------
// Scaling readiness
// ---------------------------------------------------------------------------
export type Readiness = 'ready_to_scale' | 'scale_cautiously' | 'optimize_first' | 'inventory_constraint' | 'cash_flow_constraint' | 'insufficient_data';
export interface ReadinessInputs {
  conversions: number; dataDays: number; minConversions: number;
  contributionAfterAds: number | null; contributionMargin: number | null; cpa: number | null; breakEvenCpa: number | null;
  available: number | null; dailyUnitsAtScale: number | null; nextArrivalDays: number | null; incoming: number | null; leadDays: number | null; productionCapacityPerDay: number | null;
  workingCapital: number | null; cashNeedAtScale: number | null; outstandingCod: number | null;
  deliveryRate: number | null; rtoRate: number | null; newCreativesLast14: number; dataReliability: 'high' | 'medium' | 'low';
}
export interface Check { key: string; label: string; state: 'pass' | 'warn' | 'fail' | 'unknown'; detail: string }
/** Deterministic, documented rules (docs/marketing/MARKETING_METRICS.md#scaling-readiness). Evaluated in this order. */
export function scalingReadiness(x: ReadinessInputs, money: (minor: number) => string = (m) => (m / 100).toFixed(0)): { status: Readiness; checks: Check[]; coverDays: number | null } {
  const checks: Check[] = [];
  const add = (key: string, label: string, state: Check['state'], detail: string) => checks.push({ key, label, state, detail });
  const coverDays = x.available !== null && x.dailyUnitsAtScale ? x.available / x.dailyUnitsAtScale : null;
  const enough = x.conversions >= x.minConversions * 2 && x.dataDays >= 14;
  add('data', 'Enough history', enough ? 'pass' : 'fail', `${x.conversions} conversions over ${x.dataDays} days (need ${x.minConversions * 2} and 14 days).`);
  add('profit', 'Current profitability', x.contributionAfterAds === null ? 'unknown' : x.contributionAfterAds > 0 ? 'pass' : 'fail', x.contributionAfterAds === null ? 'Contribution unknown (costs missing).' : `Contribution after advertising: ${money(x.contributionAfterAds)}.`);
  add('margin', 'Contribution margin', x.contributionMargin === null ? 'unknown' : x.contributionMargin >= 0.15 ? 'pass' : x.contributionMargin > 0 ? 'warn' : 'fail', x.contributionMargin === null ? 'Unknown.' : `${Math.round(x.contributionMargin * 100)}% of net revenue.`);
  const cpaRatio = x.cpa !== null && x.breakEvenCpa ? x.cpa / x.breakEvenCpa : null;
  add('cpa', 'CPA vs break-even CPA', cpaRatio === null ? 'unknown' : cpaRatio <= 0.7 ? 'pass' : cpaRatio < 1 ? 'warn' : 'fail', cpaRatio === null ? 'Unknown.' : `CPA is ${Math.round(cpaRatio * 100)}% of break-even.`);
  const invShort = coverDays !== null && x.leadDays !== null && coverDays < x.leadDays && (x.nextArrivalDays === null || x.nextArrivalDays > coverDays);
  add('inventory', 'Available inventory at higher spend', coverDays === null ? 'unknown' : invShort ? 'fail' : coverDays < (x.leadDays ?? 0) + 7 ? 'warn' : 'pass', coverDays === null ? 'No stock data.' : `Covers ${Math.floor(coverDays)} days at the scaled sales rate.`);
  add('incoming', 'Incoming inventory', x.incoming === null ? 'unknown' : x.incoming > 0 ? 'pass' : 'warn', x.incoming === null ? 'Unknown.' : x.nextArrivalDays !== null ? `${x.incoming} units, next arrival in ${x.nextArrivalDays} days.` : `${x.incoming} units on order or in production.`);
  add('capacity', 'Manufacturing capacity', x.productionCapacityPerDay === null ? 'unknown' : x.dailyUnitsAtScale !== null && x.productionCapacityPerDay < x.dailyUnitsAtScale ? 'warn' : 'pass', x.productionCapacityPerDay === null ? 'Not recorded.' : `${x.productionCapacityPerDay} units/day.`);
  add('lead', 'Replenishment lead time', x.leadDays === null ? 'unknown' : 'pass', x.leadDays === null ? 'Unknown.' : `${x.leadDays} days.`);
  const cashShort = x.workingCapital !== null && x.cashNeedAtScale !== null && x.cashNeedAtScale > x.workingCapital;
  add('cash', 'Working capital', x.workingCapital === null || x.cashNeedAtScale === null ? 'unknown' : cashShort ? 'fail' : x.cashNeedAtScale > x.workingCapital * 0.7 ? 'warn' : 'pass', x.workingCapital === null ? 'Money balances unknown.' : `Need ${money(x.cashNeedAtScale ?? 0)} vs available ${money(x.workingCapital)}.`);
  add('cod', 'Outstanding COD', x.outstandingCod === null ? 'unknown' : 'pass', x.outstandingCod === null ? 'Unknown.' : `${money(x.outstandingCod)} awaiting settlement (not counted as available cash).`);
  add('delivery', 'Delivery success rate', x.deliveryRate === null ? 'unknown' : x.deliveryRate >= 0.8 ? 'pass' : x.deliveryRate >= 0.7 ? 'warn' : 'fail', x.deliveryRate === null ? 'Unknown.' : `${Math.round(x.deliveryRate * 100)}% delivered.`);
  add('rto', 'RTO rate', x.rtoRate === null ? 'unknown' : x.rtoRate <= 0.2 ? 'pass' : x.rtoRate <= 0.3 ? 'warn' : 'fail', x.rtoRate === null ? 'Unknown.' : `${Math.round(x.rtoRate * 100)}% returned.`);
  add('creative', 'Creative testing capacity', x.newCreativesLast14 >= 3 ? 'pass' : x.newCreativesLast14 >= 1 ? 'warn' : 'fail', `${x.newCreativesLast14} new creatives launched in 14 days.`);
  add('history', 'Historical performance', enough ? 'pass' : 'unknown', enough ? 'Enough history to project.' : 'Short history.');
  add('reliability', 'Data reliability', x.dataReliability === 'high' ? 'pass' : x.dataReliability === 'medium' ? 'warn' : 'fail', `Data reliability: ${x.dataReliability}.`);
  const state = (k: string) => checks.find((c) => c.key === k)!.state;
  let status: Readiness;
  if (!enough) status = 'insufficient_data';
  else if (state('profit') === 'fail' || state('cpa') === 'fail' || state('rto') === 'fail' || state('delivery') === 'fail') status = 'optimize_first';
  else if (state('inventory') === 'fail') status = 'inventory_constraint';
  else if (state('cash') === 'fail') status = 'cash_flow_constraint';
  else if (checks.some((c) => c.state === 'warn') || x.dataReliability !== 'high') status = 'scale_cautiously';
  else status = 'ready_to_scale';
  return { status, checks, coverDays };
}

// ---------------------------------------------------------------------------
// Growth health score
// ---------------------------------------------------------------------------
export interface HealthComponent { key: string; label: string; score: number | null; weight: number; detail: string }
export const DEFAULT_HEALTH_WEIGHTS: Record<string, number> = {
  profitability: 3, acquisition: 2, testing: 1, creative: 1, conversion: 1, retention: 1, diversification: 1, organic: 0.5,
  attribution: 1, inventory: 1, cash: 1, delivery: 1.5, completeness: 1,
};
export const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
export function healthScore(components: HealthComponent[]) {
  const known = components.filter((c) => c.score !== null && c.weight > 0);
  const totalW = components.reduce((s, c) => s + c.weight, 0);
  const knownW = known.reduce((s, c) => s + c.weight, 0);
  if (!knownW || knownW / totalW < 0.5) return { score: null, status: 'insufficient_data' as const, coverage: totalW ? knownW / totalW : 0 };
  const score = Math.round(known.reduce((s, c) => s + c.score! * c.weight, 0) / knownW);
  return { score, status: (score >= 70 ? 'healthy' : score >= 45 ? 'needs_attention' : 'critical') as 'healthy' | 'needs_attention' | 'critical', coverage: knownW / totalW };
}

// ---------------------------------------------------------------------------
// CRO prioritisation
// ---------------------------------------------------------------------------
export interface CroWeights { impact: number; evidence: number; confidence: number; effort: number; risk: number }
export const DEFAULT_CRO_WEIGHTS: CroWeights = { impact: 1, evidence: 1, confidence: 1, effort: 1, risk: 1 };
/** 0-100: benefit (impact x evidence x confidence) discounted by effort and risk. Inputs are 1-5. */
export function croScore(x: { impact: number; evidence: number; confidence: number; effort: number; risk: number }, w: CroWeights = DEFAULT_CRO_WEIGHTS) {
  const benefit = Math.pow(x.impact / 5, w.impact) * Math.pow(x.evidence / 5, w.evidence) * Math.pow(x.confidence / 5, w.confidence);
  const ease = Math.pow((6 - x.effort) / 5, w.effort) * Math.pow((6 - x.risk) / 5, w.risk);
  return Math.round(100 * benefit * ease);
}

// ---------------------------------------------------------------------------
// Funnel
// ---------------------------------------------------------------------------
export interface FunnelCounts { sessions: number; productViews: number; addToCart: number; beginCheckout: number; purchases: number }
export function funnelSteps(f: FunnelCounts) {
  const steps = [['Sessions', f.sessions], ['Product views', f.productViews], ['Add to cart', f.addToCart], ['Begin checkout', f.beginCheckout], ['Purchases', f.purchases]] as const;
  return steps.map(([label, n], i) => ({ label, count: n, fromPrev: i === 0 ? null : safeDiv(n, steps[i - 1]![1]), fromTop: safeDiv(n, f.sessions), dropOff: i === 0 ? null : (() => { const r = safeDiv(n, steps[i - 1]![1]); return r === null ? null : 1 - r; })() }));
}

// ---------------------------------------------------------------------------
// UTM builder with a personal-data guard
// ---------------------------------------------------------------------------
const PII = [/[^\s@]+@[^\s@]+\.[^\s@]+/, /\+?\d[\d\s-]{8,}\d/, /\b(name|email|phone|mobile|address|cnic)=/i];
export function containsPii(v: string) { return PII.some((re) => re.test(v)); }
export const slugUtm = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80);
export function buildUtmUrl(p: { baseUrl: string; source: string; medium: string; campaign: string; content?: string | null; term?: string | null }) {
  let url: URL;
  try { url = new URL(p.baseUrl); } catch { throw new Error('Enter a full URL starting with https://'); }
  if (url.protocol !== 'https:') throw new Error('Use an https:// URL.');
  const all = [p.baseUrl, p.source, p.medium, p.campaign, p.content ?? '', p.term ?? ''].join(' ');
  if (containsPii(all)) throw new Error('UTM values and URLs must not contain email addresses, phone numbers or other personal details.');
  const vals: [string, string | null | undefined][] = [['utm_source', p.source], ['utm_medium', p.medium], ['utm_campaign', p.campaign], ['utm_content', p.content], ['utm_term', p.term]];
  for (const [k, v] of vals) if (v) url.searchParams.set(k, slugUtm(v));
  return url.toString();
}

// ---------------------------------------------------------------------------
// Period comparison helpers
// ---------------------------------------------------------------------------
export function addDaysIso(date: string, n: number): string { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export function comparisonWindows(today: string) {
  const y = addDaysIso(today, -1);
  const monthStart = `${today.slice(0, 8)}01`;
  const prevMonthEnd = addDaysIso(monthStart, -1);
  const prevMonthStart = `${prevMonthEnd.slice(0, 8)}01`;
  const dayOfMonth = Number(today.slice(8, 10));
  const prevMonthSameDay = addDaysIso(prevMonthStart, Math.min(dayOfMonth, Number(prevMonthEnd.slice(8, 10))) - 1);
  return {
    today: { from: today, to: today }, yesterday: { from: y, to: y },
    // Completed days only: today's advertising data is always partial.
    last7: { from: addDaysIso(today, -7), to: y }, prev7: { from: addDaysIso(today, -14), to: addDaysIso(today, -8) },
    month: { from: monthStart, to: today }, prevMonthToDate: { from: prevMonthStart, to: prevMonthSameDay },
  };
}

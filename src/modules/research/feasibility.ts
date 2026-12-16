/**
 * Product financial feasibility (docs/research/PRODUCT_VALIDATION.md#feasibility). Pure and deterministic.
 * Money: integer minor units. Rates: basis points (1% = 100 bp). Everything is an estimate built from labelled
 * assumptions; results are never shown as actual performance.
 *
 * Per PLACED order (COD reality: some orders are returned to origin and earn nothing):
 *   gross            = price × (1 − discount)
 *   net revenue      = gross ÷ (1 + sales tax)            (tax-inclusive shelf price)
 *   delivered share  = 1 − RTO rate
 *   revenue          = delivered share × net revenue
 *   payment fees     = delivered share × gross × fee rate
 *   product cost     = delivered share × landed cost + damage rate × landed cost   (returned stock is resaleable)
 *   logistics        = forward courier + RTO rate × return cost
 *   contribution     = revenue − fees − product cost − logistics − CPA
 */

export interface FeasibilityInputs {
  priceMinor: number; discountBp: number; taxBp: number;
  rawMaterialMinor: number; manufacturingMinor: number; packagingMinor: number; inboundMinor: number;   // landed cost parts per unit
  courierMinor: number; returnCostMinor: number; rtoBp: number; paymentFeeBp: number; damageBp: number;
  cpaMinor: number;                 // advertising cost per placed order
  fixedLaunchMinor: number;         // one-off: samples, lab tests, design, photography, registration
  moqUnits: number;                 // first production / purchase quantity
  monthlyOrders: number;            // planning volume for working capital
  cashCycleMonths: number;          // months between paying for stock/ads and collecting COD cash
}
export interface FeasibilityResult {
  landedMinor: number; grossMinor: number; netRevenueMinor: number; revenuePerOrderMinor: number; feesMinor: number; productCostMinor: number; logisticsMinor: number;
  contributionPerOrderMinor: number; grossMarginBp: number | null; contributionMarginBp: number | null; breakEvenCpaMinor: number;
  breakEvenOrders: number | null; inventoryInvestmentMinor: number; workingCapitalMinor: number; viable: boolean; warnings: string[];
}

const bp = (minor: number, rateBp: number) => Math.round((minor * rateBp) / 10000);
const int = (n: number, what: string) => { if (!Number.isInteger(n) || n < 0) throw new Error(`${what} must be a whole, non-negative number`); return n; };

export function feasibility(i: FeasibilityInputs): FeasibilityResult {
  for (const [k, v] of Object.entries(i)) int(v as number, k);
  for (const k of ['discountBp', 'taxBp', 'rtoBp', 'paymentFeeBp', 'damageBp'] as const) if (i[k] > 10000) throw new Error(`${k} must be at most 10000 bp`);
  const warnings: string[] = [];
  const landed = i.rawMaterialMinor + i.manufacturingMinor + i.packagingMinor + i.inboundMinor;
  const gross = i.priceMinor - bp(i.priceMinor, i.discountBp);
  const net = Math.round((gross * 10000) / (10000 + i.taxBp));
  const deliveredBp = 10000 - i.rtoBp;
  const revenue = bp(net, deliveredBp);
  const fees = bp(bp(gross, deliveredBp), i.paymentFeeBp);
  const productCost = bp(landed, deliveredBp) + bp(landed, i.damageBp);
  const logistics = i.courierMinor + bp(i.returnCostMinor, i.rtoBp);
  const contribution = revenue - fees - productCost - logistics - i.cpaMinor;
  const grossMarginBp = net > 0 ? Math.round(((net - landed) * 10000) / net) : null;
  const contributionMarginBp = revenue > 0 ? Math.round((contribution * 10000) / revenue) : null;
  const breakEvenCpa = contribution + i.cpaMinor;
  const breakEvenOrders = contribution > 0 ? Math.ceil(i.fixedLaunchMinor / contribution) : null;
  const inventory = i.moqUnits * landed;
  const perOrderCash = i.cpaMinor + i.courierMinor;
  const workingCapital = inventory + i.fixedLaunchMinor + i.monthlyOrders * i.cashCycleMonths * perOrderCash;
  if (!landed) warnings.push('Landed cost is zero: add raw material, manufacturing, packaging and inbound costs before trusting this result.');
  if (!i.cpaMinor) warnings.push('No advertising cost per order was entered.');
  if (i.rtoBp === 0) warnings.push('RTO is 0%: unusual for COD in Pakistan; check the assumption.');
  if (contribution <= 0) warnings.push('Each placed order loses money at these assumptions.');
  if (i.moqUnits && i.monthlyOrders && i.moqUnits / i.monthlyOrders > 6) warnings.push(`The first order covers ${Math.round(i.moqUnits / i.monthlyOrders)} months of planned sales: check shelf life and cash.`);
  return { landedMinor: landed, grossMinor: gross, netRevenueMinor: net, revenuePerOrderMinor: revenue, feesMinor: fees, productCostMinor: productCost, logisticsMinor: logistics,
    contributionPerOrderMinor: contribution, grossMarginBp, contributionMarginBp, breakEvenCpaMinor: breakEvenCpa, breakEvenOrders, inventoryInvestmentMinor: inventory, workingCapitalMinor: workingCapital,
    viable: contribution > 0, warnings };
}

/** Conservative / optimistic scenarios derived from a base: explicit, documented adjustments (never hidden). */
export const SCENARIO_RULES = {
  conservative: { price: -1000, cpa: 3000, rto: 500, cost: 1000, orders: -3000 },
  optimistic: { price: 0, cpa: -2000, rto: -300, cost: -500, orders: 3000 },
} as const;
export function deriveScenario(base: FeasibilityInputs, kind: keyof typeof SCENARIO_RULES): FeasibilityInputs {
  const r = SCENARIO_RULES[kind];
  const adj = (v: number, b: number) => Math.max(0, v + bp(v, b));
  return { ...base, priceMinor: adj(base.priceMinor, r.price), cpaMinor: adj(base.cpaMinor, r.cpa), rtoBp: Math.min(10000, Math.max(0, base.rtoBp + r.rto)),
    rawMaterialMinor: adj(base.rawMaterialMinor, r.cost), manufacturingMinor: adj(base.manufacturingMinor, r.cost), packagingMinor: adj(base.packagingMinor, r.cost), inboundMinor: adj(base.inboundMinor, r.cost),
    monthlyOrders: Math.max(0, base.monthlyOrders + Math.round((base.monthlyOrders * r.orders) / 10000)) };
}
export const SCENARIO_NOTE = 'Conservative: price −10%, CPA +30%, RTO +5 points, unit costs +10%, volume −30%. Optimistic: CPA −20%, RTO −3 points, unit costs −5%, volume +30%.';

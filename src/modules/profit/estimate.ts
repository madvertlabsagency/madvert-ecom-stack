/**
 * Typical costs as the owner states them ("courier 200 to 350 a parcel", "ads about 1,000 an order"). They are used only
 * for a clearly labelled estimate next to the real figures and are never posted to the ledger. As soon as the real
 * cost of a kind is recorded in a period, its estimate is not used for that period.
 */
import { addDays } from './periods';

export interface CostEstimates { courierLowMinor?: number | null; courierHighMinor?: number | null; adsPerOrderMinor?: number | null; adTaxBp?: number | null; teamMonthlyMinor?: number | null; toolsMonthlyMinor?: number | null }
export interface EstimateRow { label: string; low: number; high: number; how: string }

/** Monthly amount for from..to, each day counted as its share of its own month. */
export function monthlyShare(monthlyMinor: number, from: string, to: string): number {
  const perMonth = new Map<string, number>();
  for (let d = from; d <= to; d = addDays(d, 1)) perMonth.set(d.slice(0, 7), (perMonth.get(d.slice(0, 7)) ?? 0) + 1);
  let total = 0;
  for (const [ym, days] of perMonth) {
    const [y, m] = ym.split('-').map(Number) as [number, number];
    total += Math.round((monthlyMinor * days) / new Date(Date.UTC(y, m, 0)).getUTCDate());
  }
  return total;
}

export function estimateCosts(e: CostEstimates, a: { orders: number; from: string; to: string; firstSale: string | null; missing: string[] }): EstimateRow[] {
  const rows: EstimateRow[] = [];
  if (!a.orders || !a.firstSale) return rows;
  const lowC = e.courierLowMinor ?? e.courierHighMinor, highC = e.courierHighMinor ?? e.courierLowMinor;
  if (lowC && highC && a.missing.includes('Courier')) rows.push({ label: 'Courier', low: lowC * a.orders, high: highC * a.orders, how: `${a.orders} order(s) at the usual rate per parcel` });
  if (e.adsPerOrderMinor && a.missing.includes('Meta Ads')) rows.push({ label: 'Meta Ads', low: e.adsPerOrderMinor * a.orders, high: e.adsPerOrderMinor * a.orders, how: `${a.orders} order(s) at the usual ad cost per order` });
  if (e.adsPerOrderMinor && e.adTaxBp && a.missing.includes('Tax on ads') && a.missing.includes('Meta Ads')) { const v = Math.round((e.adsPerOrderMinor * a.orders * e.adTaxBp) / 10_000); rows.push({ label: 'Tax on ads', low: v, high: v, how: `${e.adTaxBp / 100}% of the ad cost` }); }
  const from = a.from > a.firstSale ? a.from : a.firstSale;
  if (from > a.to) return rows;
  for (const [label, monthly] of [['Team', e.teamMonthlyMinor], ['Tools and subscriptions', e.toolsMonthlyMinor]] as const) {
    if (!monthly || !a.missing.includes(label)) continue;
    const v = monthlyShare(monthly, from, a.to);
    rows.push({ label, low: v, high: v, how: `monthly cost for the days ${from} to ${a.to}` });
  }
  return rows;
}

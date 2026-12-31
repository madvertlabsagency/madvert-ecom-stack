import { describe, expect, it } from 'vitest';
import { estimateCosts, monthlyShare } from '@/modules/profit/estimate';

const rates = { courierLowMinor: 20000, courierHighMinor: 35000, adsPerOrderMinor: 100000, teamMonthlyMinor: 5000000 };
const all = ['Courier', 'Meta Ads', 'Tax on ads', 'Team'];

describe('estimated costs', () => {
  it('shares a monthly cost over the days of each month', () => {
    expect(monthlyShare(3100000, '2026-12-01', '2026-12-31')).toBe(3100000);
    expect(monthlyShare(3100000, '2026-12-03', '2026-12-12')).toBe(1000000);
    expect(monthlyShare(3000000, '2026-11-30', '2026-12-01')).toBe(100000 + Math.round(3000000 / 31));
  });
  it('uses the stated rates per order, from the first sale', () => {
    const rows = estimateCosts(rates, { orders: 2, from: '2000-01-01', to: '2026-12-31', firstSale: '2026-12-01', missing: all });
    expect(rows.map((r) => [r.label, r.low, r.high])).toEqual([['Courier', 40000, 70000], ['Meta Ads', 200000, 200000], ['Team', 5000000, 5000000]]);
  });
  it('adds the ad tax and monthly tools', () => {
    const rows = estimateCosts({ adsPerOrderMinor: 100000, adTaxBp: 700, toolsMonthlyMinor: 700000 }, { orders: 3, from: '2026-12-01', to: '2026-12-31', firstSale: '2026-12-01', missing: [...all, 'Tools and subscriptions'] });
    expect(rows.map((r) => [r.label, r.low])).toEqual([['Meta Ads', 300000], ['Tax on ads', 21000], ['Tools and subscriptions', 700000]]);
  });
  it('stops estimating a cost once the real one is recorded, and shows nothing without sales or rates', () => {
    const a = { orders: 2, from: '2026-12-01', to: '2026-12-31', firstSale: '2026-12-01' };
    expect(estimateCosts(rates, { ...a, missing: ['Meta Ads'] }).map((r) => r.label)).toEqual(['Meta Ads']);
    expect(estimateCosts(rates, { ...a, orders: 0, missing: all })).toEqual([]);
    expect(estimateCosts({}, { ...a, missing: all })).toEqual([]);
  });
});

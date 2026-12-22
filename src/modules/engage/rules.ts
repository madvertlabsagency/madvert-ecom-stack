/**
 * Madvert Engage configurable thresholds (stored in engage.settings.rules, merged over these defaults).
 * Every figure here is a business rule chosen by the brand, not a fact about customers. Documented in
 * docs/engage/CUSTOMER_SEGMENTATION.md. Money thresholds are minor units of the brand currency.
 */
import { z } from 'zod';

const asc = (n: number) => z.array(z.number().nonnegative()).length(n).refine((a) => a.every((v, i) => i === 0 || v >= a[i - 1]!), 'must be ascending');

export const RulesSchema = z.object({
  newCustomerDays: z.number().int().min(1).max(365),
  vipMinOrders: z.number().int().min(2).max(100),
  vipMinRevenueMinor: z.number().int().min(0),
  highValueMinRevenueMinor: z.number().int().min(0),
  atRiskFactor: z.number().min(1).max(10),          // overdue when days since last order > own interval × factor
  atRiskMinDays: z.number().int().min(7).max(365),  // never "at risk" before this many days
  inactiveDays: z.number().int().min(30).max(1000),
  winbackMinDays: z.number().int().min(30).max(1000),
  winbackMaxDays: z.number().int().min(60).max(2000),
  recentlyDeliveredDays: z.number().int().min(1).max(90),
  replenishWindowDays: z.number().int().min(0).max(60),
  minIntervalSamples: z.number().int().min(2).max(100),  // product repurchase interval needs this many observed gaps
  opportunityConversionPct: z.number().min(0).max(100),
  rfm: z.object({
    recencyDays: asc(4),      // ≤ [0] → R5, ≤ [1] → R4, ≤ [2] → R3, ≤ [3] → R2, else R1
    frequency: asc(4),        // ≥ [0] → F2, ≥ [1] → F3, ≥ [2] → F4, ≥ [3] → F5, else F1
    monetaryMinor: asc(4),    // ≥ [0] → M2 ... ≥ [3] → M5, else M1
  }),
});
export type Rules = z.infer<typeof RulesSchema>;

export const DEFAULT_RULES: Rules = {
  newCustomerDays: 60,
  vipMinOrders: 4,
  vipMinRevenueMinor: 1_500_000,          // Rs 15,000
  highValueMinRevenueMinor: 1_000_000,    // Rs 10,000
  atRiskFactor: 1.5,
  atRiskMinDays: 45,
  inactiveDays: 180,
  winbackMinDays: 120,
  winbackMaxDays: 540,
  recentlyDeliveredDays: 14,
  replenishWindowDays: 7,
  minIntervalSamples: 5,
  opportunityConversionPct: 5,
  rfm: { recencyDays: [30, 60, 120, 240], frequency: [2, 3, 5, 8], monetaryMinor: [400_000, 800_000, 1_500_000, 3_000_000] },
};

/** Stored rules over the defaults; anything invalid falls back to the default (never throws on read). */
export function resolveRules(stored: unknown): Rules {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const merged = { ...DEFAULT_RULES, ...s, rfm: { ...DEFAULT_RULES.rfm, ...((s.rfm as object) ?? {}) } };
  const r = RulesSchema.safeParse(merged);
  return r.success ? r.data : DEFAULT_RULES;
}

# Marketing metrics

All amounts are integer minor units in the brand currency. Ratios are computed only when the denominator is above zero
(otherwise "n/a"). Code: `src/modules/growth/metrics.ts`; tests: `tests/unit/growth-metrics.test.ts`.

## Four views that are never mixed

| Metric | Formula | Meaning |
|---|---|---|
| Platform ROAS | platform-attributed purchase value ÷ ad spend | What Meta/Google claim. Overlaps between platforms, counts orders later cancelled or returned. |
| MER | store net revenue ÷ total ad spend | Blended, de-duplicated. |
| Delivered ROAS | revenue of delivered orders ÷ ad spend | Only parcels that reached the customer. |
| Contribution after ads | order contribution − ad spend × (1 + ad tax) | Profit after product, packaging, courier, RTO, fees and ads. |
| Cash after ads | COD/prepaid cash collected − ad cash out | Period cash view. |

Ad invoices booked in Madvert Profit are shown for reconciliation only and are never added to marketing spend (no double
count). Marketing spend = ad spend with tax + other marketing costs (influencers, production).

## Unit economics per placed order

```
shipped   = 1 − cancelRate
delivered = shipped × (1 − rtoRate)
returned  = shipped × rtoRate
fees      = revenue × (codShare × codFeeBp + (1 − codShare) × paymentFeeBp) / 10000
deliveredMargin = revenue − COGS − packaging − courier − fees
returnLoss      = courier + rtoCost + packaging + COGS × damageRateBp / 10000
contribution    = delivered × deliveredMargin − returned × returnLoss
break-even CPA  = contribution / (1 + adTaxBp / 10000)      (0 when contribution ≤ 0)
break-even ROAS = AOV / break-even CPA                       (n/a when contribution ≤ 0)
```

COGS comes from Profit product costs; RTO, cancel and COD shares from Track history per SKU; settings supply defaults
when history is short. A sale without a product cost is marked provisional, never costed at zero.

In-transit orders are valued at the expected delivery rate and flagged "expected"; the share of contribution that is
expected rather than realized is shown on every dashboard.

## Campaign classification

Evaluated in order: insufficient data (spend, conversions or days below minimum) → unprofitable (contribution after ads
< 0) → at risk (CPA up ≥ 20%, CPA within 10% of break-even, or stock runs out before the next replenishment) → needs
optimization (above target CPA, CTR or CVR down ≥ 20%) → potential scaling opportunity (CPA ≤ 70% of break-even,
stable trend, 2× minimum conversions) → healthy. Every recommendation carries its evidence.

## Creative fatigue

Compares the last 7 completed days with the 14 days before them (days −21 to −8) for the same creative; thresholds can be changed per brand (`growth.settings.fatigue`). Needs minimum impressions and spend in both windows.
Signals: link CTR −20%, frequency +20%, CPA +25%, CVR −20%. **Confirmed** needs ≥ 2 signals, a CTR drop significant at
p < 0.05 (two-proportion z-test), CPA up, and spend that did not shift more than 60% between windows. Otherwise
**potential**. Age alone never marks fatigue.

## Experiments

Two-proportion z-test against the control on the primary metric (CTR/hook rate per impression, CVR per session). Every
variant needs the minimum conversions; otherwise inconclusive. Observational comparisons are labelled as correlation.

## Scaling simulator

CPA at the new budget = current CPA × (new ÷ current spend)^k, k = 0.35 conservative, 0.20 base, 0.10 optimistic,
then user adjustments. Projects orders, deliveries, revenue, ad cash, contribution, operating profit, units needed,
stockout day (with Supply arrivals and RTO restock) and the working capital needed given the COD settlement lag.

## Scaling readiness

15 checks (history, profitability, margin, CPA vs break-even, inventory cover vs lead time, incoming stock, capacity,
working capital, outstanding COD, delivery rate, RTO, creative capacity, data reliability). Status in order:
insufficient data → optimize first (profit, CPA, delivery or RTO fails) → inventory constraint → cash-flow constraint
→ scale cautiously (any warning) → ready to scale.

## Growth health score

Weighted average of 13 components (profitability 3, delivery 1.5, acquisition 2, others 1, organic 0.5). Unknown
components are left out; with under half the weight known the score is "insufficient data".

## CRO priority

`100 × (impact/5)(evidence/5)(confidence/5) × ((6−effort)/5)((6−risk)/5)`, inputs 1–5.

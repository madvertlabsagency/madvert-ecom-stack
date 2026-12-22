# Customer segmentation

All thresholds are in `engage.settings.rules` (defaults in `src/modules/engage/rules.ts`), editable in Settings.
Saving recalculates every customer and refreshes the built-in segments.

## Lifecycle (one stage per customer)

Checked in this order:
1. **prospect** — no non-cancelled order.
2. **inactive** — days since last order > `inactiveDays` (180).
3. **at_risk** — 2+ orders and days since last > max(`atRiskMinDays` 45, own average gap × `atRiskFactor` 1.5);
   or one order and older than the new-customer window.
4. **vip** — orders ≥ `vipMinOrders` (4) or lifetime revenue ≥ `vipMinRevenue` (Rs 15,000).
5. **returning** — 2+ orders.
6. **new** — one order within `newCustomerDays` (60).

"VIP" is also kept as a flag, so a VIP who lapses shows as at risk *and* VIP ("VIP customers who have gone quiet").

## RFM

- Recency: days since last order ≤ 30/60/120/240 → R5/R4/R3/R2, else R1.
- Frequency: orders ≥ 2/3/5/8 → F2/F3/F4/F5, else F1.
- Monetary: lifetime revenue ≥ Rs 4,000/8,000/15,000/30,000 → M2..M5, else M1.
- Names (first match wins): Champions (R≥4,F≥4) · Cannot lose (R≤2,F≥4,M≥4) · At risk (R≤2,F≥3) · Loyal (F≥4 or F≥3&R≥3)
  · Potential loyalists (R≥4,F≥2) · New (R≥4) · Promising (R=3,F=1) · Needs attention (R=3) · Hibernating (F≥2) · Lost.

## Intervals and replenishment

- Customer interval: mean gap between consecutive non-cancelled orders (needs 2+ orders).
- Product interval: median gap after an order containing the SKU, across customers; used only with at least
  `minIntervalSamples` (5) observed gaps. No assumed consumption rate is ever used.
- Expected next order = last order + customer interval (else product interval). It is an estimate and labelled so.

## Churn risk score (0–100, transparent)

| Indicator | Points |
|---|---|
| Overdue vs own usual gap (or one order older than 45 days: 20) | 35 |
| Inactive beyond `inactiveDays` | 25 |
| Last order returned to origin | 15 |
| Unresolved complaint ticket(s) | 15 |
| Most recent order cancelled | 10 |
| Last order refunded | 10 |

Each customer's reasons are listed on their profile.

## Segment builder

Definition: nested groups `{ match: 'all' | 'any', rules: [...] }`; the UI offers up to 3 groups × 4 conditions.
Fields: lifecycle, RFM segment and scores, orders, revenue (major units), days since first/last order/delivery,
replenishment due in days, average gap, risk, bought SKU, tag, country, city, acquisition source, wholesale, VIP, email
and WhatsApp consent, open tickets, open complaints. Unknown values never match a comparison.

**Consent filter**: a segment with a marketing channel keeps only active customers whose latest consent for that channel
is `granted` and who are not suppressed. The number excluded is shown.

**Estimated opportunity** = size × average order value × `opportunityConversionPct` (5 %). For comparing segments only.

## Built-in segments

First-time, Returning, High-value, Frequent buyers, VIP, Recently delivered, Approaching replenishment, Inactive,
Eligible for win-back (email; excludes open complaints), Wholesale, Unresolved support issues, Email consent, WhatsApp consent.

Never: segments by health condition, or inferring a condition from a product purchased.

# Analytics definitions

All numbers are queries over stored rows (`src/modules/track/analytics.ts`); nothing is estimated. Demo rows
(`is_demo`) are excluded unless explicitly included. "Cohort" = shipments created in the selected date range (brand
time zone) matching the courier/city/status filters.

| Metric | Definition |
|---|---|
| Total orders | Orders placed in the period |
| Total shipments | Shipments (parcels) created in the period |
| Awaiting fulfillment | Cohort shipments whose current status is before courier pickup |
| In transit | Currently picked up, in transit, at a facility, delayed or damaged |
| Out for delivery | Currently out for delivery |
| Delivered | Currently delivered |
| Failed attempts | Currently attempted, customer unavailable or address issue |
| Delayed | With an open "delayed" exception (courier delay or past SLA) |
| RTO | In the return flow (requested, returning, returned) |
| Pending COD | Outstanding COD on delivered shipments not yet settled and not overdue |
| Overdue COD | Outstanding COD past the expected settlement date |
| Avg delivery days | Mean of delivered_at − dispatched_at for delivered cohort shipments |
| Delivery success rate | Delivered ÷ (delivered + returned + lost) |
| First-attempt rate | Delivered with no failed attempt ÷ delivered |
| RTO rate | Return-flow shipments ÷ dispatched shipments |
| Courier cost per delivery | (charges + deductions from settlement evidence) ÷ delivered shipments with evidence |

COD: a delivered shipment is never treated as paid. Settlement status comes only from payout evidence (CSV upload
with payout reference/date, optional file in private storage). Finance OS receives an export; no ledger is kept here.

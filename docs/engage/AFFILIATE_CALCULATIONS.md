# Affiliate and influencer calculations (Phase 4 — designed, not built)

- Eligible revenue = delivered order revenue attributed by a unique code or link, less refunds/returns.
- Commission = eligible revenue × configured rate; adjusted after refunds; a person approves before "paid" (paid status
  comes from Profit).
- An order is attributed to at most one source (code beats link beats platform claim) to avoid double counting across
  creators, Meta and email; Growth's `order_attribution` stays the single attribution record.
- Contribution = eligible revenue − product cost − packaging − shipping − gifted product cost − fees − commission.

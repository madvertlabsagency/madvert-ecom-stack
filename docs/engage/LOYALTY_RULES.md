# Loyalty rules (Phase 6 — designed, not built)

No loyalty points, tiers or rewards exist yet. Design constraints for when they are built:
- Points from verified, delivered orders only (COD: after delivery and the return window); reversed on refund/cancel/RTO.
- Append-only ledger with audit; expiry and redemption rules configurable.
- Redemption through Shopify discounts (no checkout changes).
- Every reward's cost is calculated and reported to Profit; programmes must stay contribution-positive.
- Refund amounts must first be stored by Track (today only the refund event is logged).

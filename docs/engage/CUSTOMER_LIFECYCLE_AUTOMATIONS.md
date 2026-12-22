# Customer lifecycle automations (Phase 3 — designed, not built)

Nothing in this file runs today. There is no automation engine in Engage yet, and external messaging is off.

## Plan

Reuse Track's automation engine (`src/modules/track/automations`) pattern: rule → condition → delay → action, with
idempotency keys, run logs and the brand's emergency stop (`engage.settings.automation_emergency_stop`, already in
Settings). Every journey will have versions, a test mode that only targets staff, suppression rules and deduplication.

| Journey | Trigger (from data Engage already has) | Stop conditions |
|---|---|---|
| Welcome | Email consent granted | Unsubscribe, purchase |
| Abandoned checkout | Needs Shopify checkout access (not available yet) or Shopify's native flow | Purchase, opt-out |
| First purchase | First valid order — without duplicating Shopify's confirmation | — |
| Post-purchase | Delivery recorded by Track | Open complaint |
| Replenishment | `expected_next_on` within window (observed intervals) | New order, opt-out |
| Cross-sell | Delivered order | Unresolved serious complaint |
| Win-back | Built-in win-back segment | Order, opt-out |
| VIP | Becomes VIP | — |
| Review request | Delivered + waiting period | Open complaint; never only to happy customers; no incentives for positive reviews |

Where the brand's email provider already has these flows (e.g. Shopify Messaging or Klaviyo), Engage will sync audiences
to the provider instead of sending itself.

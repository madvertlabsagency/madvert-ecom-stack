# Database schema

Migrations: `supabase/migrations/` (apply in order). Schemas `core` (tenancy, integrations, platform) and `track`
(logistics). Neither schema is exposed through the Supabase Data API; the app connects with `DATABASE_URL`.
`anon` has no access to any table (tested).

## core
| Table | Purpose |
|---|---|
| organizations, brands, brand_domains | Tenancy. Brand flags: `messaging_enabled` (default false), `automations_paused` (emergency stop), `show_powered_by` (default false), `tracking_page_url`, support/policy URLs, `is_demo` |
| profiles, organization_members, brand_members | Staff and roles (owner/admin/operations/finance/support/viewer) |
| stores | Shopify stores: domain, status (pending/verified/error/disabled), granted scopes, sync cursors, `writeback_enabled`, `writeback_tested_at` |
| integration_connections, integration_secrets | Integration metadata; encrypted secrets (no staff access at all) |
| webhook_events | Every inbound webhook, unique `(source, external_id)` |
| background_jobs | Durable queue: status, attempts, backoff, idempotency key, dead letter |
| synchronization_logs, audit_logs, rate_limits | Sync history, append-only audit trail, fixed-window limits |

## track
| Table | Purpose |
|---|---|
| shipment_statuses | The 22 canonical statuses (code, label, stage, terminal, exception) |
| orders, order_items, fulfillments | Imported Shopify (or manual/CSV) orders. Contact stored as `email_hash`, `phone_hash` (last 10 digits), `phone_last4`; raw contact only for notifications |
| courier_providers | Registry: manual/generic/shopify available; leopards, postex, trax, instaworld `awaiting_documentation`; tcs, mnp, blueex, callcourier, dhl, fedex, ups planned |
| courier_connections, courier_status_mappings | Per-brand courier accounts; provider-status → canonical mapping (unmapped codes raise an exception, never guessed) |
| shipments | One per parcel; unique `(brand_id, tracking_number_normalized)`; current + provider status, ETA with source, COD amount |
| shipment_events | Every event, unique `(shipment_id, dedupe_key)`, `applied` flag (history kept even when not current) |
| tracking_tokens | sha256 hash + encrypted token, scope order/shipment, revocation, expiry |
| shipment_exceptions, delivery_attempts | Operations tasks; attempt history |
| settlement_batches, cod_settlements | COD expected/settled/charges/deductions; generated `outstanding_amount`, `discrepancy_amount` |
| notification_templates, notification_settings, notification_jobs, notification_logs | Channels, quiet hours, idempotent jobs (unique key), masked delivery logs |
| staff_notifications | In-app inbox |
| automation_rules, automation_runs | 12 rules per brand + run history |
| brand_themes | Tracking page designer draft/published JSON (validated, no HTML/scripts) |

View `track.v_shipment_facts` (security_invoker) feeds analytics.

## Status machine (src/modules/track/status.ts)
22 statuses: order_placed, awaiting_confirmation, confirmed, processing, packed, ready_for_pickup, picked_up,
in_transit, at_sorting_facility, out_for_delivery, delivery_attempted, delivery_delayed, address_issue,
customer_unavailable, delivered, return_requested, returning_to_origin, returned_to_origin, lost, damaged, cancelled,
unknown. Rules: older events don't regress (late forward progress is kept); terminal states change only by allowed
moves or audited corrections; newer lower-stage events only for exceptions/returns/re-attempts; unknown never applies.

## Storage and retention
Buckets `settlement-evidence` and `brand-assets` (private, brand-folder policies). `track.apply_retention(days)`
clears customer contact fields on old orders.

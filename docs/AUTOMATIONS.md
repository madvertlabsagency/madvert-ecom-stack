# Automations

Every rule is per brand, can be switched off, and every run is logged in `track.automation_runs`.
**Emergency stop:** Settings → "Pause all automations" (`brands.automations_paused`) stops rules, sweeps and all
notifications for that brand immediately. External messaging has its own switch (`messaging_enabled`, off by default).

| # | Rule key | Trigger → action |
|---|---|---|
| 1 | import_shopify_orders | orders/* webhooks → import order, items, fulfillments |
| 2 | upsert_shipment_on_tracking | fulfillment with tracking number → create/update shipment (one per parcel) |
| 3 | normalize_courier_events | courier/Shopify status → canonical status via mappings; every event stored |
| 4 | generate_tracking_link | dispatch → create secure link; write to Shopify only if write-back enabled and tested |
| 5 | notify_out_for_delivery | out for delivery → authorized notification (consent, quiet hours, channel templates) |
| 6 | task_on_failed_attempt | attempted / customer unavailable / address issue → operations exception |
| 7 | alert_transit_sla | in transit beyond courier SLA (+ grace_hours) → delayed exception + staff alert |
| 8 | refresh_stale_tracking | no courier change for stale_hours (36) → schedule refresh; staff alert if no adapter |
| 9 | on_delivered | delivered → close delivery tasks, start COD clock, schedule link expiry (120 days) |
| 10 | task_on_return | return flow → returns exception |
| 11 | alert_cod_overdue | COD past expected settlement date → finance alert |
| 12 | alert_courier_api_failure | repeated courier failures (3) → admin alert; retries with backoff |

Notification rules also: delayed, failed-delivery and delivered alerts per template; Shopify's own
confirmation/shipping emails are not duplicated (`SHOPIFY_NATIVE_EMAIL_EVENTS`); jobs are idempotent per
`shipment:event:channel`; test sends are available in Notification templates.

## Jobs
`core.background_jobs` types: `webhook.process`, `shipment.status_changed`, `tracking.refresh`,
`shopify.import_orders`, `shopify.writeback`, `notification.send`, `automation.sweep`. Exponential backoff; after max attempts a job becomes
`dead` and shows in System health with a Retry button. Workers: `/api/jobs/run` (Supabase Cron every minute, daily Vercel safety net) and an `after()` worker
started by each webhook. Sweep: `/api/cron/sweep` every 15 minutes (Supabase Cron).

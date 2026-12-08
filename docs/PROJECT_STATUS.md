# Project status (8 Dec 2026)

## Works now (tested)
- Admin app: tenancy, roles, 21 admin pages, setup wizard, search, analytics, audit, health.
- Shopify: webhooks → orders, items, fulfillments, one shipment per parcel; import with pagination; verification by
  live API call; branded-link write-back (off until approved). Tested against a local Shopify stand-in.
- Tracking engine: 22 statuses, out-of-order handling, exceptions, attempts, audited corrections.
- Customer tracking on the EE theme: lookup, secure links, multiple parcels, timeline, support, recommendations.
- Couriers: manual events, CSV import, generic signed webhook.
- COD: settlement CSV + evidence upload, overdue alerts, Finance OS export.
- Notifications: planning, consent, quiet hours, idempotency, Resend and WhatsApp adapters (tested with stand-ins).
- 12 automation rules, emergency stop, durable jobs with dead-letter queue.

Tests: 31 unit, 32 database/integration, 8 end-to-end browser (real theme files + production build).

## Waiting on you or third parties
| Item | Needed from |
|---|---|
| Supabase project, Vercel project, `MT_ENCRYPTION_KEY`, `CRON_SECRET` | Usama (I can do the setup once access is given) |
| Shopify Dev Dashboard app client ID/secret, protected customer data approval | Usama (store owner) |
| Write-back scope approval | Usama (optional) |
| Leopards, PostEx, Trax, Insta World API docs + test credentials | Couriers (draft email ready) |
| Resend API key + verified sending domain | Usama |
| WhatsApp Cloud API token, phone number id, approved templates | Usama / Meta |
| Madvert logo for the admin | Usama |

## Known gaps
- Designer settings drive the admin preview only; the EE storefront uses the Shopify theme editor (intended).
- Urdu tracking copy not written yet (add `locales/ur.json` in the theme).
- Frequent scheduling runs from Supabase Cron (`scripts/supabase-cron.sql`); Vercel Hobby only allows daily crons.
- Shopify compliance redaction is logged; automated per-customer redaction is a follow-up.

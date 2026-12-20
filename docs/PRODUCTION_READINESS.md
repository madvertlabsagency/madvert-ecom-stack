# Production readiness checklist

## Infrastructure
- [ ] Supabase project created; migrations applied; `core`/`track` not exposed in Data API
- [ ] Staff auth configured (email), bootstrap admin emails set
- [ ] Vercel project with all env vars; `MT_ENCRYPTION_KEY` backed up offline
- [ ] Supabase Cron set up from `scripts/supabase-cron.sql` (jobs every minute, sweep every 15 min); `/api/health` ok
- [ ] `MT_ADMIN_HOSTS` set; customer domains return 404 for admin paths

## Shopify
- [ ] App configuration deployed (`shopify app deploy`), installed, protected customer data approved
- [ ] Store verified in admin; 60-day import completed; webhooks arriving (System health)
- [ ] App Proxy `/apps/track/ping` returns `{ok:true}` on the storefront

## Theme (unpublished theme first)
- [ ] Page `tracking` with template `page.tracking`; redirect `/tracking` → `/pages/tracking`
- [ ] Lookup by email and by phone; secure link from a real shipment; multi-parcel order
- [ ] Mobile check (iPhone + Android); header/footer links
- [ ] Regression: home, product, cart drawer, checkout start, search, account, Meta Pixel events, Shopify analytics
- [ ] Page source has `noindex`; Pixel/analytics page-view URLs carry no `#t=`
- [ ] Publish only after sign-off

## Couriers
- [ ] Official docs received per courier; adapter built and tested in sandbox; status mappings reviewed
- [ ] Until then: generic webhook or CSV updates scheduled; stale-tracking alerts on

## Messaging (keep off until all ticked)
- [ ] Resend domain verified; WhatsApp templates approved; consent wording confirmed
- [ ] Test send to staff succeeded on each channel; quiet hours set; then turn messaging on

## Operations
- [ ] Automation thresholds reviewed (SLA hours, stale hours, COD days)
- [ ] COD settlement CSV format agreed with each courier; first reconciliation reviewed with finance
- [ ] Team invited with least-privilege roles; audit log reviewed weekly
- [ ] Rollback plan understood (pause automations, republish previous theme, Vercel rollback)

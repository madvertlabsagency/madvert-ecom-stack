# Madvert Engage — project status (2026-12-16)

Branch `feature/madvert-engage`, stacked on Growth (PR 4, `claude/project-thread-g6qkka`). Built in parallel with Madvert
Research (`feature/madvert-research`).

## What works
Phase 1 (CRM, Customer 360, identity sync, segments, RFM, retention, demo, reports) plus the support desk, consent and
suppression, and Shopify privacy webhooks. Everything else from the brief is documented as designed, not built
(see FEATURE_CHECKLIST.md). External messaging is off and cannot be enabled from the UI.

## Try it
1. Sign in as an owner/admin, open `/customers`, press "Create demo brand" (fictional customers; `.invalid` emails,
   `+920000000…` phones; never synced or messaged).
2. Overview → Customers → open a profile → Segments (try the win-back segment: customers without consent are excluded and
   counted) → Retention cohorts → Tickets (two safety escalations) → Duplicates (merge the WhatsApp duplicate) → Reports.
3. For a real brand: "Set up Engage", then "Sync from orders" (reads Track's imported Shopify orders).

## Parallel development notes
- Migration id `20261215000600_engage.sql`; own schema `engage`. No changes to other schemas.
- Shared files touched: `src/components/erp/modules.ts` (customers → live), `src/app/api/webhooks/shopify/route.ts`
  (privacy topics also call Engage), ERP docs (registry, ownership, contracts, migration plan, status), CLAUDE.md (Engage rules).
  Expect small text conflicts with Research in modules.ts and the ERP docs; resolve by keeping both rows.
- Not changed: auth, ERP shell, sidebar, notifications, integration center core, AI gateway.

## Verification
See the PR description for the latest command output. Browser tests need a theme checkout with
`sections/order-tracking.liquid` (not on the theme's `main`); run them with `THEME_DIR` pointing at such a checkout, as
documented in docs/marketing/PROJECT_STATUS.md.

## Next phases (proposed order)
1. Email provider (once confirmed) and audience sync of consented segments.
2. WhatsApp via the existing Track connection; unified inbox.
3. Lifecycle journeys on Track's automation engine.
4. Influencer CRM linked to Growth deals; affiliate payouts via Profit.
5. AI-assisted support drafts; loyalty after Track stores refund amounts.

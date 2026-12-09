# Madvert Growth — architecture

*Intelligence Behind Profitable Growth. A Product by Madvert Labs.*

Madvert Growth is the marketing department of the Madvert ERP. It lives at `/marketing` (alias `/growth`), uses the
shared login, brands, roles, audit log, encrypted integration secrets, design system and `ErpShell`, and owns the
`growth` schema. It is not a separate app.

## Layers

| Layer | Where | Notes |
|---|---|---|
| Schema | `supabase/migrations/20261211000100_growth.sql` | 41 tables, RLS read policy `growth.can(brand_id,'read')` on every table, **no write policies** |
| Access | `src/modules/growth/access.ts` | `growthAction(userId, brandId, cap, fn)`: checks `growth.can()` with the user's own claims, then runs as the server role in one transaction |
| Pure maths | `src/modules/growth/metrics.ts` | Unit economics, break-even, ROAS views, classification, fatigue, experiments, simulator, readiness, health, CRO, UTM. No I/O. |
| Commerce contract | `src/modules/growth/commerce.ts` | Reads Track orders/shipments, Profit product costs and ledger, Supply stock. Read-only. |
| Engine | `src/modules/growth/engine.ts` | Command center, campaign intelligence, creative performance and fatigue, break-even by SKU, readiness, health |
| Writes | `src/modules/growth/operations.ts` | Zod-validated, audited. Creatives, briefs, production, experiments, CRO, research, knowledge, content, plans, launches, tracking, UTM, change proposals |
| Alerts | `src/modules/growth/alerts.ts` | 27 rules, deduplicated, auto-resolving |
| Reports | `src/modules/growth/reports.ts` | Daily/weekly/monthly and topic reports in Profit's report model → PDF, Excel, CSV, print |
| Providers | `src/modules/growth/providers/meta.ts`, `csv.ts` | Meta read-only adapter; CSV import for any platform and for order attribution |
| Sheets | `src/modules/growth/sheets.ts` | One-way mirror ("Marketing Master"), outbox with row hashes |
| Intelligence | `src/modules/growth/intelligence.ts` | Optional Claude assistant with 13 read-only tools; deterministic rules fallback |
| UI | `src/app/marketing/**`, `src/components/growth/*` | 27 pages, server actions in `src/app/marketing/actions.ts` |
| Jobs | `src/app/api/cron/growth/route.ts` | Meta sync (last 3 days), alerts, Sheets queue per brand |

## Capabilities

`read` (any brand member), `operate` (operations role, marketing grants), `approve` (owner/admin, marketing manager),
`configure` (owner/admin), `finance` (owner/admin, finance role, marketing manager, media buyer). Money figures and the
AI assistant need `finance`; other roles see counts and ratios only. Marketing roles are granted per brand in
Settings (`growth.role_grants`).

## Why reads use the server role

Marketing views join Profit costs, Supply stock and Track deliveries. Each department's RLS would hide those from a
marketer, so pages read through `growthAction(..., 'read')` and hide money unless the user has `finance`.

## Safety switches

- `growth.settings.live_writes_enabled` is false and no platform write is implemented. Changes are proposals that a
  person approves, applies in Ads Manager and marks as applied.
- `max_daily_budget_minor` per ad account caps every budget proposal.
- `emergency_stop` blocks approving any change that increases spend.
- Nothing in Growth writes to Shopify or the theme. CRO items produce a ticket for a theme feature branch and an
  unpublished theme.

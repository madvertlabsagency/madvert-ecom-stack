# Madvert ERP — project status (2026-12-16)

| Area | State |
|---|---|
| Shared login, brands, roles, audit, Shopify connection | Live (Track PR 1) |
| ERP shell, brand switcher, department bar, quick actions | Built (Supply PR); used by Supply, Finance (Profit) and Executive; Track admin adopts it in Phase 3 |
| Executive Command Center `/dashboard` | Built: finance, supply and logistics figures, approval center, stock risks |
| Unified route aliases | Built: `/growth`, `/finance`, `/logistics`, `/inventory`, `/procurement`, `/warehouses`, `/manufacturing` |
| Logistics (Track) | Live, unchanged by this PR |
| Finance (Profit) | PR 2, unchanged by this PR |
| Supply | PR 3 — see docs/supply/FEATURE_CHECKLIST.md for per-feature status |
| Growth / Marketing | PR 4 — `/marketing` (alias `/growth`), see docs/marketing/FEATURE_CHECKLIST.md |
| Research | PR 6 — `/research`, see docs/research/FEATURE_CHECKLIST.md and docs/research/PROJECT_STATUS.md |
| Customers (Madvert Engage) | PR 5 (`feature/madvert-engage`) — `/customers`: CRM, Customer 360, segments, RFM, retention, support tickets, consent. Messaging, automations, influencers, loyalty not built; see docs/engage/FEATURE_CHECKLIST.md |
| Orders, Intelligence | Planned, not started |
| Command palette | Search box per department only; a cross-module palette is not built |

## Verification (this branch)
- `npm test`: 95 unit tests pass. `npm run test:db`: 76 database tests pass (Track, Profit, Supply, Growth).
- Browser: Growth 5, Profit 3, Supply 6 pass against the production build. Track's 8 need a theme checkout that still has
  `sections/order-tracking.liquid` (not on the theme's `main` today); see docs/marketing/PROJECT_STATUS.md.
- `next build` succeeds.

## Verification (Engage branch, 2026-12-16)
- See docs/engage/PROJECT_STATUS.md for the exact commands and results on `feature/madvert-engage`.
- Shared files touched by Engage: `src/components/erp/modules.ts` (one line: customers → live) and
  `src/app/api/webhooks/shopify/route.ts` (privacy topics also call Engage). Migration id `20261215000600_engage.sql`.
- Research branch (`feature/madvert-research`): 111 unit and 96 database tests pass (all departments); all 32
  browser tests pass against the production build, Research's 10 included (Track's need the theme branch noted above as `THEME_DIR`).

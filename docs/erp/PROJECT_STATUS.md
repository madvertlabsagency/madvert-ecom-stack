# Madvert ERP — project status (2026-12-09)

| Area | State |
|---|---|
| Shared login, brands, roles, audit, Shopify connection | Live (Track PR 1) |
| ERP shell, brand switcher, department bar, quick actions | Built (Supply PR); used by Supply, Finance (Profit) and Executive; Track admin adopts it in Phase 3 |
| Executive Command Center `/dashboard` | Built: finance, supply and logistics figures, approval center, stock risks |
| Unified route aliases | Built: `/finance`, `/logistics`, `/inventory`, `/procurement`, `/warehouses`, `/manufacturing` |
| Logistics (Track) | Live, unchanged by this PR |
| Finance (Profit) | PR 2, unchanged by this PR |
| Supply | PR 3 — see docs/supply/FEATURE_CHECKLIST.md for per-feature status |
| Orders, Growth, Research, Engage, Intelligence | Planned, not started |
| Command palette | Search box per department only; a cross-module palette is not built |

## Verification (this branch)
- `npm test`: 58 unit tests pass. `npm run test:db`: 59 database tests pass (Track, Profit, Supply).
- `npm run test:e2e`: 17 browser tests pass (Profit 3, Supply 6, Track 8) against the production build.
- `next build` succeeds.

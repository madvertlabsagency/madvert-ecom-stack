# Madvert ERP — master architecture

Madvert ERP is **one application and one database** (this repository, one Supabase project). Departments are modules in
a modular monolith, not separate apps. There is one login (Supabase Auth), one brand model (`core.brands`), one
permission model (`core.brand_members` roles plus department grants), one audit log (`core.audit_logs`) and one shell.

```
                    ┌──────────────────── ERP shell (src/components/erp) ─────────────────────┐
  login ─► brand ─► │  Executive  │  Supply  │  Finance  │  Logistics  │  Marketing  │ (planned) │
                    └─────┬───────┴────┬─────┴─────┬─────┴──────┬──────┴──────┬──────┴───────────┘
                          │            │           │            │             │
                 src/modules/erp  src/modules/  src/modules/  src/modules/  src/modules/growth
                   (read only)      supply        profit        track       (reads the other three)
                          │            │           │            │             │
                  Postgres schemas:  supply      profit        track         growth   (all share core.*)
```

## Principles

1. **One owner per business entity** (see DATA_OWNERSHIP.md). Other modules read it or send the owner a request; they
   never keep a second copy that can drift.
2. **Modules talk through contracts** (INTEGRATION_CONTRACTS.md): a typed function call inside one transaction, or an
   outbox row the owner processes. No module writes another module's tables directly.
3. **Same safety rules everywhere**: RLS on every table, staff writes through permission-checked server actions
   (`staffAction` / `supplyAction` / `growthAction`), `asSystem()` only for webhooks and jobs, secrets only server-side.
4. **Brand isolation**: every row carries `brand_id`; RLS checks membership. The brand selector in the shell sets the
   `mt_brand` cookie, and every page re-checks membership on the server.
5. **Demo data is a separate brand** flagged `core.brands.is_demo`. It never touches live Shopify inventory or the real
   books of another brand.

## The shell

`src/components/erp/shell.tsx` (`ErpShell`) gives every department the same frame: brand switcher, department bar
(from `ERP_MODULES` in `src/components/erp/modules.ts`), a department sub-nav, quick actions, a search box (command
palette entry point) and an optional banner (used for the demo warning). Supply, Finance (Profit), Marketing (Growth) and the Executive dashboard use it
today; Track admin moves in Phase 3.

## Executive dashboard

`/dashboard` (`src/app/dashboard`, `src/modules/erp/executive.ts`) reads each department's own figures:
finance (only for roles that may see finance), supply (stock value, at-risk SKUs, open POs, QC queue, pending
approvals) and logistics (in transit, open exceptions, COD outstanding/overdue from `track.cod_settlements`).
It is read-only. Approvals link to the owning department's page so that department's rules apply.

## Unified routes

| ERP route | Today it serves | Mechanism |
|---|---|---|
| `/dashboard` | Executive Command Center | real route |
| `/supply/*` | Madvert Supply | real routes |
| `/inventory`, `/procurement`, `/warehouses`, `/manufacturing` | `/supply/...` | temporary redirect (next.config.ts) |
| `/finance`, `/finance/*` | `/profit/*` | temporary redirect |
| `/logistics` | `/` (Track admin dashboard) | temporary redirect |

Redirects are `permanent: false`, so routes can later move for real without bookmarks breaking and without browsers
caching a wrong target. Existing `/profit` and Track routes are unchanged. The customer tracking page stays on the
Shopify storefront (theme repo + App Proxy) and is never part of the private ERP.

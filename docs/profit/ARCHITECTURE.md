# Architecture

## Where it lives

```
src/app/profit/            pages (founder UI), server actions, report exports
src/app/api/cron/profit-sheets/   Google Sheets sync job (Vercel Cron, every 5 minutes)
src/components/profit/     KPI tiles, period picker, charts
src/modules/profit/
  money.ts                 integer minor units, parsing, formatting, FX conversion (no floats)
  coa.ts                   default chart of accounts and categories, brand initialisation
  templates.ts             posting templates: business event -> balanced journal lines (pure functions)
  ledger.ts                postEntry / reverseEntry (the only code that writes journal rows)
  service.ts               finance operations: record sale, bill, payments, capital, transfer, return, stock loss, void, close books
  reports.ts               P&L, balance sheet, cash flow, trial balance, balances, product profitability, dashboard
  report-docs.ts, export.ts  one report model rendered to screen, PDF, Excel and CSV
  receipts.ts, ai/         receipt inbox and AI extraction (provider interface; Anthropic implementation)
  sheets/                  Google Sheets outbox and sync
supabase/migrations/20261209000100_profit.sql   the profit schema
```

## Relationship with Madvert Track

Both products are one Next.js app and one Supabase project.

- **Shared (core schema):** Supabase Auth login, `core.organizations`, `core.brands`, `core.brand_members`, roles,
  `core.audit_logs`, `core.synchronization_logs`, `core.stores` (Shopify connection), encrypted integration secrets,
  `staffAction()` and the `mt_brand` brand switcher.
- **Profit only:** the `profit` schema and the `/profit` routes, with their own layout and navigation.
- **Track only:** shipments, couriers, tracking pages (`track` schema, admin routes at `/`).

A brand created in Profit also gets Track's defaults, and the other way round a Track brand can set up its books from
`/profit/setup`. Nothing is duplicated: one login, one brand list, one courier integration (Track's).

## Request flow

1. A page calls `requireFinance()` (signed in, has a brand, role is owner/admin/finance, books are set up).
2. Reads use `asUser()`, so Postgres RLS applies (`core.can_brand(brand_id, 'finance')`).
3. Writes are server actions that call `staffAction(userId, brandId, 'finance', fn)`: the permission is checked with
   the user's own claims, then the operation runs in one database transaction with the system role.
4. An operation validates input with Zod, builds lines with a posting template, posts a journal entry (balanced or
   rejected by the database), writes an audit log row and queues a Google Sheets row, all in that one transaction.

## The ledger boundary

All ledger writes go through `ledger.ts`. If Finance OS turns out to be the better system of record, this is the
one seam to replace or mirror (see DATA_OWNERSHIP.md). Reports read only `profit.journal_lines` + `profit.accounts`,
so they keep working whatever writes the journal.

## Money

Amounts are integers in the currency's minor unit (paisa for PKR, cents for USD), `bigint` in Postgres and safe
integers in TypeScript (checked). Inputs are parsed from strings, never through floating point. Exchange rates are
`numeric(20,10)` and conversion uses BigInt with half-away-from-zero rounding.

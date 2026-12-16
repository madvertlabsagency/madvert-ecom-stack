# Migration plan to one ERP

Nothing here resets or rewrites live data. Each step is additive and reversible by reverting the code.

## Phase 1 — Finance into the shell
- Done: shared shell (`ErpShell`), `/finance` alias to `/profit`, executive dashboard reading Profit figures.
- Done: `/profit/layout.tsx` renders inside `ErpShell` (agreed with the Profit work stream).
- Later, optional: move pages physically from `/profit/*` to `/finance/*` and flip the redirect direction.

## Phase 2 — Supply inside the ERP (this PR)
- New `supply` schema, migration `20261210000100_supply.sql`, purely additive (new tables, functions, policies).
- Links to existing records by foreign key (`profit_product_id`, `profit_party_id`); nothing is copied or moved.
- Existing brands get Supply only when an owner/admin presses "Set up Supply" (`initializeSupply`). No live record is
  migrated automatically.
- Importing real stock: a person enters opening stock (`addStock`, reason `opening_balance`) or runs a stock count.
  There is no automatic import from Shopify until sync is built and verified.

## Phase 3 — Track admin into the shell
- Track's admin pages adopt `ErpShell` (Track work stream). `/logistics` already redirects to Track's dashboard.
- Customer tracking page stays on the Shopify storefront.

## Engage (Customers) — PR 5
- New `engage` schema, migration `20261215000600_engage.sql`, purely additive. Research uses its own schema and a
  different migration id; neither touches the other's tables.
- Existing brands get Engage only when an owner/admin presses "Set up Engage". Customers are created from Track's
  imported orders by "Sync from orders"; nothing is changed in Track.

## Deploying a phase
1. Apply new migrations (`supabase db push` or the SQL editor) — additive only.
2. Deploy the app. 3. Check `/api/health`, `/dashboard`, and each department's own page. 4. Rollback = redeploy the
previous build; new tables can stay (unused) safely.

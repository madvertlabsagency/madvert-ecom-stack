# Supply architecture

```
src/app/supply/*            pages (server components) + actions.ts (server actions only)
src/components/supply       UI pieces (Qty, Money, charts, status badges)
src/modules/supply
  access.ts                 supplyAction(): permission check with the user's claims, then engine work
  stock.ts                  the only writer of movements (openOp, move, shift, pickFefo, newLot)
  catalog.ts                warehouses, locations, items, suppliers (+ Profit party link)
  procurement.ts            PO lifecycle, dispatch, receiving (GRN), QC decisions
  operations.ts             manual stock, reservations, damage, transfers, counts
  bom.ts / production.ts    BOM maths, production orders, batches
  planning.ts               pure forecasting / replenishment maths
  insight.ts                pipeline, dashboard, replenishment plan, simulator, calendar
  finance.ts                supply.finance.v1 outbox → Madvert Profit
  reports.ts / documents.ts report builder (CSV/Excel/PDF via Profit's exporters), PO PDF
  demo.ts                   demo seed and reset
supabase/migrations/20261210000100_supply.sql
```

## Request flow
Page → server action (`run(cap, …)`) → `supplyAction(userId, brandId, cap, fn, warehouseId?)`:
1. opens a transaction as the signed-in user and checks `supply.can(brand, cap, warehouse)` with their claims;
2. runs the engine function with system rights inside the same transaction (tables have no write policies, so the
   browser and staff sessions can never write directly);
3. every engine write is audited (`core.audit_logs`, action `supply.*`).

Reads use `asUser()`, so RLS (`supply.can(brand_id,'read')`) applies.

## Stock ledger
Every change is an **operation** (idempotency key unique per brand) with one or more **movements**
(`supply.movements`, append-only, an immutable trigger blocks update/delete). A trigger keeps `supply.balances`
(item × warehouse × bucket × lot) in step; its `quantity >= 0` check makes overselling impossible even under
concurrent requests. `supply.balance_mismatches(brand)` recomputes balances from movements for reconciliation.

## Numbers
Quantities are exact decimals (`numeric(20,6)` in SQL, BigInt ×10⁶ in `qty.ts`) in each item's base unit (g, ml, pc).
Unit costs are numeric minor units (paisa) per base unit; document totals are integer minor units (`bigint`).
Forecasts are estimates and use ordinary numbers (planning.ts), never written to the ledger.

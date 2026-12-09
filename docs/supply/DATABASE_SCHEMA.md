# Supply database schema (`supply`)

Migration: `supabase/migrations/20261210000100_supply.sql`. Every table has `brand_id`, RLS enabled and a single
SELECT policy `supply.can(brand_id,'read')`. There are no INSERT/UPDATE/DELETE policies; writes go through server code.

| Group | Tables |
|---|---|
| Access & settings | `role_grants`, `settings`, `units`, `counters` (+ `next_number()`), function `can()` |
| Catalogue | `warehouses`, `locations`, `items`, `item_units`, `suppliers`, `supplier_items`, `supplier_prices` |
| Stock ledger | `lots`, `lot_links` (batch genealogy), `operations`, `movements`, `balances`, function `balance_mismatches()` |
| Procurement | `rfqs`, `quotations` (tables only, no UI yet), `purchase_orders`, `purchase_order_lines`, `shipments`, `shipment_lines`, `grns`, `grn_lines` |
| Quality | `inspections` |
| Warehouse | `transfers`, `transfer_lines`, `damage_records`, `stock_counts`, `stock_count_lines` |
| Production | `boms` (one active per item), `bom_components`, `production_orders`, `production_materials` |
| Planning | `policies`, `demand_daily`, `forecast_overrides` |
| Integration | `finance_requests` (outbox to Profit), `alerts` (table only, engine not built) |

## Key constraints
- `balances.quantity >= 0` (no negative stock in any bucket).
- PO lines: dispatched ≤ ordered − cancelled + allowed over-delivery; received ≤ dispatched; accepted + rejected ≤ received.
- Warehouses: a `planned` warehouse cannot be fulfilment-enabled.
- Inspections: `decided_by` required once decided.
- Suppliers: `profit_party_id` unique (one financial identity per supplier). Items: `profit_product_id` links Profit.
- `operations.idempotency_key` unique per brand (double submits are no-ops).

## Buckets
`available`, `reserved`, `quality_hold`, `damaged`, `wip`, `in_transit`. Own transfers in transit sit in the destination
warehouse's `in_transit` bucket. Supplier goods are **not** in any bucket until received; they are tracked on the PO
and shipment lines (not dispatched / in transit / received).

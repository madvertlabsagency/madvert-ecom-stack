# Madvert Profit integration

Contract `supply.finance.v1` (full table in docs/erp/INTEGRATION_CONTRACTS.md).

- Supply never writes `profit.*` tables. It calls Profit's service functions inside the same transaction:
  `createParty` (supplier identity), `recordBill` (goods received, pending approval), `recordInventoryAdjustment`
  (`write_off`, `capitalise`).
- Requests are created automatically by stock events and **sent by a person** with the finance capability from
  `/supply/finance`. Each is sent once (`idempotencyKey = supply:<request id>`).
- Payments, approvals of bills and period locks are Profit's. Supply shows the bill status read back from Profit
  (`Refresh from Profit`).
- Product links: `supply.items.profit_product_id` (set automatically when SKUs match at item creation).
- Demo brand: has its own Profit books (initialised when the demo is created), so demo bills never reach real books.

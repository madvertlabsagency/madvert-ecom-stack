# Integration contracts

## `supply.finance.v1` — Supply → Profit (built)

Outbox: `supply.finance_requests` (`kind`, `status`, `payload` jsonb, `profit_ref`, `idempotency_key`). Created inside
the same transaction as the stock event, sent by a person with the `finance` capability from `/supply/finance`.

| kind | Created when | Sent as | Profit function |
|---|---|---|---|
| `purchase_commitment` | PO approved | not sent (informational) | — |
| `goods_received` | QC accepts goods (or receipt of non-QC goods) | supplier bill, pending approval, `sourceSystem='supply'`, `idempotencyKey='supply:<request id>'` | `recordBill` |
| `write_off` | damage approved | inventory adjustment `write_off` | `recordInventoryAdjustment` |
| `production_cost` | production completed | adjustment `capitalise` with the chosen expense category, or accepted with no posting when already booked to stock | `recordInventoryAdjustment` |

Guarantees: each request is sent at most once (status check + Profit idempotency key); a failed send rolls back the whole transaction, so the request stays `pending`
and the error is shown to the user; `refreshFinanceStatuses` reads bill/payment status back for display. Supply never marks anything paid.

## Supply ↔ Shopify (designed, not built)

Inventory sync will reuse the core Shopify connection. Only warehouses with `fulfillment_enabled` and a mapped
Shopify location will push `available` quantities. Demo brands are excluded by design. Until built, the settings page
shows it as off.

## Track → Supply returns (designed, not built)

When Track marks a parcel returned (RTO) and it is received at a warehouse, Track will call a Supply function that
records a return to `quality_hold` for inspection. Not built; no data flows today.

## `growth.commerce.v1` — Track, Profit, Supply → Growth (built, read-only)

Growth reads orders, deliveries, RTO and COD from Track, product costs, ad invoices and money balances from Profit,
and stock, incoming and lead times from Supply. Nothing is copied or written back. Details:
docs/marketing/INTEGRATION_CONTRACTS.md.

## `engage.commerce.v1` — Track, Profit, Growth → Engage (built, read-only)

`loadOrders(tx, brandId, customerIds?)` returns per order: id, number, customer id, placed date, total (minor units),
currency, cancelled, RTO, delivered date, refund (0 until Track stores amounts) and SKUs (Shopify variant id mapped through
`profit.products`). Sources: `engage.order_links` + `track.orders`, latest `track.shipments`, `track.order_items`.
Demo brands read `engage.demo_orders` instead. CAC comes from `growth` `commandCenter()` (Growth's own definition).
Nothing is written back.

## Shopify privacy webhooks → Engage (built; shared-file change)

`src/app/api/webhooks/shopify/route.ts` keeps Track's handling and additionally calls
`handleShopifyPrivacy(brandId, topic, payload)` for `customers/redact` (erase matching Engage customers, keep hashed
suppressions) and `customers/data_request` (recorded in `engage.privacy_requests` for a person). Coordinate any other
change to this route with the Track work stream.

## ERP shell contract (built)

`<ErpShell staff module title tagline nav quick search banner>`; `module` must be a key in `ERP_MODULES`.

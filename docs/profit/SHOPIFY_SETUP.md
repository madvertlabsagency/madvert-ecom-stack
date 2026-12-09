# Shopify

**Status:** the store connection is shared with Madvert Track (`core.stores`, Shopify Dev Dashboard app, client
credentials). Importing orders into the books is **not built yet** (Phase 3). See also `docs/SHOPIFY_SETUP.md` for
connecting the store.

## Today

Record Shopify sales with **Record Sale** and put the Shopify order number in "Shopify order number". The same number
cannot be recorded twice, and a future import will skip orders already recorded.

## Phase 3 plan (to be built from Shopify's Admin GraphQL documentation)

- Import orders, refunds and Shopify Payments payouts with the existing app token, read-only scopes.
- Map line items to products by variant ID (`profit.products.shopify_variant_id`).
- Revenue recognition per brand setting (on order, or on fulfilment for COD).
- Payouts reconcile against the bank account; Shopify fees become payment fees.
- Every imported record uses `source_system='shopify'` and the Shopify GID as `source_ref`.

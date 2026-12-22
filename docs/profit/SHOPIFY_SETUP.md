# Shopify

**Status:** built. The store connection is shared with Madvert Track (`core.stores`); connect it once in **Connections**.

## What happens

- Track imports changed orders every 15 minutes and keeps Shopify's money breakdown in `track.orders.amounts` (current
  quantities, so edits and removed items are already reflected).
- The job `profit.shopify_sales` (`src/modules/profit/shopify.ts`) books each order once as a sale on the order date,
  with `source_system='shopify'` and `source_ref='order:<Shopify id>'`. Cancelled orders are not booked.
- Lines are matched to products by variant ID, then SKU, then exact product name. No match or no cost in force: the sale
  is marked **cost missing**, never zero.
- When the order changes, or a missing cost is entered with a start date on or before the order, the sale is voided
  (reversed) and booked again. A cost that was already known never re-prices a past sale.
- Sales are owed by **Shopify customers** until a payment is recorded: Shopify does not say which bank account was paid.

## Left to a person

The job result lists orders under `review` and leaves them untouched when: the amounts do not add up, prices include
tax, the currency differs from the books, the period is closed, or payments or returns are recorded against the sale.
A sale recorded by hand with the same order number, or an imported sale a person voided, is respected.
A COD parcel that comes back counts as revenue until the order is cancelled in Shopify or a return is recorded.
Payouts and money-only refunds are not imported.

Revenue is recognized on the order date (`on_sale`), the only basis built.

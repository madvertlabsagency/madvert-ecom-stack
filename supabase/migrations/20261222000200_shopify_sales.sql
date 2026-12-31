-- Shopify sales in Madvert Profit: Track keeps the money breakdown of each order as Shopify reports it (current
-- quantities, i.e. after edits, removals and returns), and Profit's own sync books it (src/modules/profit/shopify.ts).
alter table track.orders add column if not exists amounts jsonb;
comment on column track.orders.amounts is 'Shopify money breakdown in shop currency: {total, shipping, tax, taxesIncluded, lines:[{title, sku, variantId, quantity, unitPrice, discountedUnitPrice}]}; amounts are decimal strings';

-- Fetch existing orders again (last 60 days) so they get their amounts.
update core.stores set last_order_sync_at = null where status = 'verified';

-- Typical costs the owner states (e.g. "courier 200 to 350 per parcel"). Shown beside the books, never posted to them.
alter table profit.brand_settings add column if not exists cost_estimates jsonb not null default '{}'::jsonb;

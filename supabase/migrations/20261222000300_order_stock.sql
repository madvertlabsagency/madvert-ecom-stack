-- Shopify orders take stock in Madvert Supply (src/modules/supply/orders.ts). Internal only: nothing is sent to Shopify.
alter table supply.settings add column if not exists orders_from timestamptz;
comment on column supply.settings.orders_from is 'Orders placed at or after this moment take stock; null = off. Set it to the moment the opening stock was counted.';
alter table supply.settings add column if not exists orders_checked_at timestamptz;
alter table supply.settings add column if not exists orders_review jsonb not null default '[]'::jsonb;
comment on column supply.settings.orders_review is 'Orders of the last run that need a person: [{order, why}]';
create index if not exists movements_shopify_order_idx on supply.movements (brand_id, ref_id) where ref_type = 'shopify_order';

-- Madvert Supply: inventory, procurement, inbound logistics, warehouses, manufacturing and quality control.
--
-- Builds on core (organizations, brands, members, audit) and links to profit (vendors, products) without
-- duplicating them. Owns everything in schema `supply`. See docs/supply/ARCHITECTURE.md and docs/supply/INVENTORY_RULES.md.
--
-- Quantities: numeric(20,6) in the item's base unit (g, ml or pc). Units are converted in application code before
-- anything is stored, so incompatible units can never be summed.
-- Money: unit costs are numeric minor units (paisa) per base unit; document totals are bigint minor units.
--
-- Stock: `movements` is an append-only ledger. `balances` is maintained by a trigger in the same transaction and can
-- never go negative (check constraint), which is the concurrency control against over-issuing, double reservation
-- and overselling: two transactions that both try to take the last unit serialize on the balance row and the second
-- one fails.
--
-- Access: staff read through RLS (supply.can(brand, 'read')). There are no write policies for `authenticated`:
-- every write goes through server code that first checks supply.can(brand, capability) with the user's own claims.

create schema if not exists supply;
grant usage on schema supply to authenticated, service_role;
revoke all on schema supply from anon;

-- ---------------------------------------------------------------------------
-- Permissions: core roles plus optional supply-specific grants
-- ---------------------------------------------------------------------------
create table supply.role_grants (
  brand_id uuid not null references core.brands(id) on delete cascade,
  user_id uuid not null references core.profiles(id) on delete cascade,
  role text not null check (role in ('procurement_manager', 'warehouse_manager', 'warehouse_operator', 'production_manager',
    'quality_controller', 'finance_reviewer', 'analyst')),
  warehouse_ids uuid[],                     -- null = every warehouse of the brand
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (brand_id, user_id, role)
);

-- Capabilities: read, operate (stock movements, receiving, dispatch, counts), procure (suppliers, quotes, PO drafts),
-- produce (production orders), quality (inspection decisions and batch release), approve (PO approval, write-offs,
-- production approval, count approval), configure (warehouses, items, BOMs, settings), finance (send to Profit).
create or replace function supply.can(p_brand uuid, p_cap text, p_warehouse uuid default null) returns boolean
language sql stable security definer set search_path = supply, core, pg_temp
as $$
  with r as (select core.brand_role(p_brand) as role)
  select case
    when (select role from r) is null then false
    when (select role from r) in ('owner', 'admin') then true
    when p_cap = 'read' then true
    when (select role from r) = 'operations' and p_cap in ('operate', 'procure', 'produce') then true
    when (select role from r) = 'finance' and p_cap = 'finance' then true
    else exists (
      select 1 from supply.role_grants g
       where g.brand_id = p_brand and g.user_id = core.current_user_id()
         and (p_warehouse is null or g.warehouse_ids is null or p_warehouse = any (g.warehouse_ids))
         and case g.role
           when 'procurement_manager' then p_cap in ('procure', 'operate')
           when 'warehouse_manager'   then p_cap in ('operate', 'configure')
           when 'warehouse_operator'  then p_cap = 'operate'
           when 'production_manager'  then p_cap in ('produce', 'operate')
           when 'quality_controller'  then p_cap = 'quality'
           when 'finance_reviewer'    then p_cap = 'finance'
           else false end)
  end
$$;

-- ---------------------------------------------------------------------------
-- Settings, units, counters
-- ---------------------------------------------------------------------------
create table supply.settings (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  is_demo boolean not null default false,              -- demo workspace: can be reset, never connected to Shopify
  currency char(3) not null default 'PKR',
  default_safety_days int not null default 14 check (default_safety_days between 0 and 365),
  default_target_cover_days int not null default 45 check (default_target_cover_days between 1 and 730),
  default_review_days int not null default 7 check (default_review_days between 1 and 90),
  po_approval_threshold_minor bigint not null default 0 check (po_approval_threshold_minor >= 0), -- POs above need approval; 0 = all
  expiry_alert_days int[] not null default '{180,90,60,30}',
  shopify_sync_mode text not null default 'off' check (shopify_sync_mode in ('off', 'read_only', 'push_finished_goods')),
  ai_enabled boolean not null default false,
  ai_monthly_budget_cents bigint,
  health_weights jsonb not null default '{}'::jsonb,
  initialized_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Global unit catalogue. Every quantity is stored in its dimension's base unit (g, ml, pc).
create table supply.units (
  code text primary key check (code ~ '^[a-z_]{1,16}$'),
  name text not null,
  dimension text not null check (dimension in ('mass', 'volume', 'count')),
  to_base numeric(20, 9) not null check (to_base > 0)
);
insert into supply.units (code, name, dimension, to_base) values
  ('mg', 'Milligram', 'mass', 0.001), ('g', 'Gram', 'mass', 1), ('kg', 'Kilogram', 'mass', 1000),
  ('ml', 'Millilitre', 'volume', 1), ('l', 'Litre', 'volume', 1000),
  ('pc', 'Piece', 'count', 1);

create table supply.counters (
  brand_id uuid not null references core.brands(id) on delete cascade,
  key text not null,
  next_value bigint not null default 1,
  primary key (brand_id, key)
);
create or replace function supply.next_number(p_brand uuid, p_key text) returns bigint
language sql as $$
  insert into supply.counters (brand_id, key, next_value) values (p_brand, p_key, 2)
  on conflict (brand_id, key) do update set next_value = supply.counters.next_value + 1
  returning next_value - 1
$$;

-- ---------------------------------------------------------------------------
-- Warehouses and storage locations
-- ---------------------------------------------------------------------------
create table supply.warehouses (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9-]{2,16}$'),
  name text not null check (length(name) between 1 and 120),
  country char(2) not null default 'PK',
  city text,
  kind text not null default 'warehouse' check (kind in ('warehouse', 'processing', 'collection_point', 'distribution')),
  status text not null default 'active' check (status in ('active', 'planned', 'inactive')),
  fulfillment_enabled boolean not null default false,   -- may ship customer orders (never true while planned)
  fulfillment_markets char(2)[] not null default '{}',  -- countries this location may fulfil
  capacity_note text,
  storage_requirements text,
  responsible_user_id uuid references core.profiles(id),
  shopify_location_id text,
  created_at timestamptz not null default now(),
  unique (brand_id, code),
  check (not (status = 'planned' and fulfillment_enabled))
);
create unique index warehouses_shopify_uq on supply.warehouses (brand_id, shopify_location_id) where shopify_location_id is not null;

create table supply.locations (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  warehouse_id uuid not null references supply.warehouses(id) on delete cascade,
  parent_id uuid references supply.locations(id) on delete cascade,
  kind text not null check (kind in ('zone', 'rack', 'shelf', 'bin')),
  code text not null,
  name text not null,
  purpose text check (purpose in ('raw_material', 'packaging', 'finished_goods', 'quality_hold', 'damaged_returns', 'fulfillment',
    'processing', 'intake', 'consolidation', 'collection')),
  unique (warehouse_id, code)
);

-- ---------------------------------------------------------------------------
-- Items (materials, packaging, finished goods, bundles) and suppliers
-- ---------------------------------------------------------------------------
create table supply.items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  sku text not null check (length(sku) between 1 and 80),
  name text not null check (length(name) between 1 and 160),
  kind text not null check (kind in ('raw_material', 'ingredient', 'packaging', 'consumable', 'finished_good', 'bundle', 'sample')),
  base_unit text not null references supply.units(code) check (base_unit in ('g', 'ml', 'pc')),
  category text,
  description text,
  requires_qc boolean not null default false,          -- receipts land in quality hold until inspected
  track_expiry boolean not null default false,
  shelf_life_days int check (shelf_life_days > 0),
  standard_cost_minor numeric(24, 6) check (standard_cost_minor >= 0), -- per base unit; used when a lot has no cost
  spec_status text not null default 'unverified' check (spec_status in ('unverified', 'sample', 'validated')),
  profit_product_id uuid references profit.products(id) on delete set null,
  shopify_variant_id text,
  shopify_inventory_item_id text,
  sync_to_shopify boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (brand_id, sku),
  check (not sync_to_shopify or kind in ('finished_good'))
);
create index on supply.items (brand_id, kind);
create unique index items_shopify_uq on supply.items (brand_id, shopify_inventory_item_id) where shopify_inventory_item_id is not null;

-- Item-specific pack units ("carton" of 50 pieces, "jar" of 30 g). Dimension units come from supply.units.
create table supply.item_units (
  item_id uuid not null references supply.items(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null check (code ~ '^[a-z_]{1,16}$'),
  name text not null,
  to_base numeric(20, 9) not null check (to_base > 0),
  primary key (item_id, code)
);

-- Procurement profile of a vendor. The financial identity (payables, payments) is the linked Madvert Profit vendor.
create table supply.suppliers (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  name text not null check (length(name) between 1 and 160),
  company_name text,
  contact_name text,
  phone text,
  email text,
  whatsapp text,
  city text,
  country char(2) default 'PK',
  payment_terms_days int check (payment_terms_days between 0 and 365),
  advance_pct numeric(5, 2) check (advance_pct between 0 and 100),
  certificates text,
  notes text,
  is_sample_profile boolean not null default false,     -- details are illustrative until replaced
  profit_party_id uuid references profit.parties(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now()
);
create unique index suppliers_name_uq on supply.suppliers (brand_id, lower(name));
create unique index suppliers_party_uq on supply.suppliers (profit_party_id) where profit_party_id is not null;

create table supply.supplier_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  supplier_id uuid not null references supply.suppliers(id) on delete cascade,
  item_id uuid not null references supply.items(id) on delete cascade,
  supplier_sku text,
  unit_price_minor numeric(24, 6) check (unit_price_minor >= 0),   -- per base unit, in `currency`
  currency char(3) not null default 'PKR',
  moq numeric(20, 6) check (moq > 0),                                -- base units
  pack_size numeric(20, 6) check (pack_size > 0),                    -- order in multiples of this
  production_lead_days int check (production_lead_days >= 0),
  transport_lead_days int check (transport_lead_days >= 0),
  is_preferred boolean not null default false,
  unique (supplier_id, item_id)
);
create index on supply.supplier_items (item_id);

create table supply.supplier_prices (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  supplier_id uuid not null references supply.suppliers(id) on delete cascade,
  item_id uuid not null references supply.items(id) on delete cascade,
  unit_price_minor numeric(24, 6) not null,
  currency char(3) not null,
  effective_date date not null,
  source text not null check (source in ('manual', 'quotation', 'purchase_order')),
  source_id uuid,
  created_at timestamptz not null default now()
);
create index on supply.supplier_prices (supplier_id, item_id, effective_date desc);

-- ---------------------------------------------------------------------------
-- Lots and the stock ledger
-- ---------------------------------------------------------------------------
create table supply.lots (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  item_id uuid not null references supply.items(id) on delete cascade,
  code text not null,                       -- internal batch number
  supplier_lot text,
  supplier_id uuid references supply.suppliers(id),
  source text not null check (source in ('opening', 'receipt', 'production', 'adjustment', 'return')),
  source_id uuid,
  mfg_date date,
  expiry_date date,
  unit_cost_minor numeric(24, 6),           -- per base unit in brand currency; null = unknown (never zero)
  qc_status text not null default 'not_required' check (qc_status in ('not_required', 'awaiting', 'under_testing', 'quarantined',
    'approved', 'conditional', 'rejected', 'recalled')),
  notes text,
  created_at timestamptz not null default now(),
  unique (item_id, code)
);
create index on supply.lots (brand_id, expiry_date) where expiry_date is not null;

-- Batch genealogy: which input lots went into which output lot.
create table supply.lot_links (
  brand_id uuid not null references core.brands(id) on delete cascade,
  parent_lot_id uuid not null references supply.lots(id),
  child_lot_id uuid not null references supply.lots(id),
  production_order_id uuid,
  quantity numeric(20, 6) not null,
  primary key (parent_lot_id, child_lot_id)
);

-- One business operation (a receipt, a transfer dispatch, a count approval). Idempotency key per brand.
create table supply.operations (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null,
  ref_type text,
  ref_id uuid,
  idempotency_key text,
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, idempotency_key)
);

-- Buckets: available (unrestricted, sellable/usable), reserved (allocated to an order or a production order),
-- quality_hold (received, awaiting inspection), damaged (not usable, pending write-off or claim),
-- wip (issued to production), in_transit (own stock moving between warehouses; warehouse = destination).
create table supply.movements (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  operation_id uuid not null references supply.operations(id),
  item_id uuid not null references supply.items(id),
  lot_id uuid not null references supply.lots(id),
  warehouse_id uuid not null references supply.warehouses(id),
  bucket text not null check (bucket in ('available', 'reserved', 'quality_hold', 'damaged', 'wip', 'in_transit')),
  quantity numeric(20, 6) not null check (quantity <> 0),
  movement_type text not null check (movement_type in ('opening', 'adjustment', 'receipt', 'qc_accept', 'qc_reject', 'reserve', 'unreserve',
    'issue', 'consume', 'return_from_wip', 'produce', 'transfer_out', 'transfer_in', 'transit_loss', 'damage', 'damage_reversal',
    'write_off', 'count', 'sale', 'return_in', 'return_to_supplier', 'release')),
  reason_code text,
  ref_type text,
  ref_id uuid,
  occurred_at timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now()
);
create index on supply.movements (brand_id, occurred_at desc);
create index on supply.movements (item_id, warehouse_id);
create index on supply.movements (ref_type, ref_id);
create index on supply.movements (operation_id);

create table supply.balances (
  brand_id uuid not null references core.brands(id) on delete cascade,
  item_id uuid not null references supply.items(id),
  lot_id uuid not null references supply.lots(id),
  warehouse_id uuid not null references supply.warehouses(id),
  bucket text not null,
  quantity numeric(20, 6) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (item_id, lot_id, warehouse_id, bucket),
  constraint balance_not_negative check (quantity >= 0)
);
create index on supply.balances (brand_id, warehouse_id);

create or replace function supply.apply_movement() returns trigger language plpgsql as $$
declare it record; lt record; wh record;
begin
  select brand_id into it from supply.items where id = new.item_id;
  select brand_id, item_id into lt from supply.lots where id = new.lot_id;
  select brand_id, status into wh from supply.warehouses where id = new.warehouse_id;
  if it.brand_id <> new.brand_id or lt.brand_id <> new.brand_id or wh.brand_id <> new.brand_id or lt.item_id <> new.item_id then
    raise exception 'Movement mixes brands or lots of another item';
  end if;
  if wh.status = 'planned' and new.quantity > 0 and new.bucket <> 'in_transit' then
    raise exception 'This warehouse is only planned. Activate it before receiving stock.';
  end if;
  -- Update first (row lock serializes concurrent movements); insert only for a new row. A CHECK on the proposed
  -- insert row would fire before ON CONFLICT, so a negative first movement fails here as it should.
  update supply.balances set quantity = quantity + new.quantity, updated_at = now()
   where item_id = new.item_id and lot_id = new.lot_id and warehouse_id = new.warehouse_id and bucket = new.bucket;
  if not found then
    insert into supply.balances (brand_id, item_id, lot_id, warehouse_id, bucket, quantity)
    values (new.brand_id, new.item_id, new.lot_id, new.warehouse_id, new.bucket, new.quantity)
    on conflict (item_id, lot_id, warehouse_id, bucket) do update set quantity = supply.balances.quantity + excluded.quantity, updated_at = now();
  end if;
  return new;
exception when check_violation then
  raise exception 'Not enough stock: this would take % below zero in % (%).',
    (select sku from supply.items where id = new.item_id), new.bucket, (select code from supply.warehouses where id = new.warehouse_id)
    using errcode = 'check_violation';
end $$;
create trigger t_movement_apply after insert on supply.movements for each row execute function supply.apply_movement();

create or replace function supply.immutable() returns trigger language plpgsql as $$
begin
  if current_setting('supply.allow_reset', true) = 'on' then return coalesce(old, new); end if;
  raise exception 'Stock movements are immutable. Record a correcting movement instead.';
end $$;
create trigger t_movement_immutable before update or delete on supply.movements for each row execute function supply.immutable();

-- Reconciliation control: balances must equal the sum of movements. Returns the rows that disagree.
create or replace function supply.balance_mismatches(p_brand uuid)
returns table (item_id uuid, lot_id uuid, warehouse_id uuid, bucket text, ledger numeric, balance numeric)
language sql stable as $$
  with l as (select m.item_id, m.lot_id, m.warehouse_id, m.bucket, sum(m.quantity) q from supply.movements m where m.brand_id = p_brand group by 1, 2, 3, 4)
  select coalesce(l.item_id, b.item_id), coalesce(l.lot_id, b.lot_id), coalesce(l.warehouse_id, b.warehouse_id), coalesce(l.bucket, b.bucket),
         coalesce(l.q, 0), coalesce(b.quantity, 0)
    from l full join (select * from supply.balances where brand_id = p_brand) b
      on b.item_id = l.item_id and b.lot_id = l.lot_id and b.warehouse_id = l.warehouse_id and b.bucket = l.bucket
   where coalesce(l.q, 0) <> coalesce(b.quantity, 0)
$$;

-- ---------------------------------------------------------------------------
-- Quotations and purchase orders
-- ---------------------------------------------------------------------------
create table supply.rfqs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  item_id uuid not null references supply.items(id),
  quantity numeric(20, 6) not null check (quantity > 0),
  needed_by date,
  quality_requirements text,
  status text not null default 'open' check (status in ('open', 'awarded', 'closed')),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, number)
);
create table supply.quotations (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  rfq_id uuid references supply.rfqs(id) on delete cascade,
  supplier_id uuid not null references supply.suppliers(id),
  item_id uuid not null references supply.items(id),
  quantity numeric(20, 6) not null check (quantity > 0),
  unit_price_minor numeric(24, 6) not null check (unit_price_minor >= 0),
  currency char(3) not null default 'PKR',
  moq numeric(20, 6),
  transport_minor bigint not null default 0 check (transport_minor >= 0),
  duties_minor bigint not null default 0 check (duties_minor >= 0),
  lead_days int check (lead_days >= 0),
  advance_pct numeric(5, 2) check (advance_pct between 0 and 100),
  payment_terms text,
  valid_until date,
  status text not null default 'received' check (status in ('received', 'accepted', 'rejected', 'expired')),
  notes text,
  created_at timestamptz not null default now()
);

create table supply.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  supplier_id uuid not null references supply.suppliers(id),
  destination_warehouse_id uuid not null references supply.warehouses(id),
  status text not null default 'draft' check (status in ('draft', 'approval_required', 'approved', 'sent', 'confirmed', 'in_production',
    'ready', 'partially_dispatched', 'dispatched', 'partially_received', 'received', 'closed', 'cancelled', 'disputed')),
  currency char(3) not null default 'PKR',
  order_date date not null,
  expected_dispatch date,
  expected_delivery date,
  payment_terms_days int,
  advance_minor bigint not null default 0 check (advance_minor >= 0),
  transport_minor bigint not null default 0 check (transport_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  subtotal_minor bigint not null default 0,
  total_minor bigint not null default 0,
  quality_requirements text,
  quotation_id uuid references supply.quotations(id),
  notes text,
  approved_by uuid, approved_at timestamptz,
  sent_at timestamptz, confirmed_at timestamptz, closed_at timestamptz,
  cancel_reason text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, number)
);
create index on supply.purchase_orders (brand_id, status);

create table supply.purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  purchase_order_id uuid not null references supply.purchase_orders(id) on delete cascade,
  line_no int not null,
  item_id uuid not null references supply.items(id),
  order_unit text not null,                 -- unit the supplier was asked in (kg, pc, carton)
  order_unit_qty numeric(20, 6) not null check (order_unit_qty > 0),
  qty_ordered numeric(20, 6) not null check (qty_ordered > 0),   -- base units
  unit_price_minor numeric(24, 6) not null check (unit_price_minor >= 0),  -- per base unit
  line_total_minor bigint not null,
  qty_cancelled numeric(20, 6) not null default 0 check (qty_cancelled >= 0),
  qty_dispatched numeric(20, 6) not null default 0 check (qty_dispatched >= 0),
  qty_received numeric(20, 6) not null default 0 check (qty_received >= 0),
  qty_accepted numeric(20, 6) not null default 0 check (qty_accepted >= 0),
  qty_rejected numeric(20, 6) not null default 0 check (qty_rejected >= 0),
  over_receipt_allowed numeric(20, 6) not null default 0 check (over_receipt_allowed >= 0),  -- approved tolerance
  unique (purchase_order_id, line_no),
  -- the same unit can never be both "not yet dispatched" and "dispatched", nor received twice
  check (qty_dispatched <= qty_ordered - qty_cancelled + over_receipt_allowed),
  check (qty_received <= qty_dispatched),
  check (qty_accepted + qty_rejected <= qty_received)
);

-- ---------------------------------------------------------------------------
-- Inbound shipments (supplier dispatches) and goods received notes
-- ---------------------------------------------------------------------------
create table supply.shipments (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  purchase_order_id uuid not null references supply.purchase_orders(id),
  origin text,
  destination_warehouse_id uuid not null references supply.warehouses(id),
  status text not null default 'in_transit' check (status in ('in_transit', 'partially_received', 'received', 'cancelled')),
  carrier text,
  tracking_number text,
  dispatched_on date not null,
  expected_arrival date,
  arrived_on date,
  transport_minor bigint not null default 0 check (transport_minor >= 0),
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, number)
);
create table supply.shipment_lines (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  shipment_id uuid not null references supply.shipments(id) on delete cascade,
  po_line_id uuid not null references supply.purchase_order_lines(id),
  item_id uuid not null references supply.items(id),
  qty_dispatched numeric(20, 6) not null check (qty_dispatched > 0),
  qty_received numeric(20, 6) not null default 0 check (qty_received >= 0),
  qty_damaged numeric(20, 6) not null default 0 check (qty_damaged >= 0),   -- arrived damaged: supplier claim, not stock
  qty_missing numeric(20, 6) not null default 0 check (qty_missing >= 0),   -- short-shipped
  check (qty_received + qty_damaged + qty_missing <= qty_dispatched)
);

create table supply.grns (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  shipment_id uuid references supply.shipments(id),
  transfer_id uuid,
  purchase_order_id uuid references supply.purchase_orders(id),
  warehouse_id uuid not null references supply.warehouses(id),
  received_on date not null,
  received_by uuid,
  notes text,
  document_paths text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (brand_id, number)
);
create table supply.grn_lines (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  grn_id uuid not null references supply.grns(id) on delete cascade,
  item_id uuid not null references supply.items(id),
  lot_id uuid references supply.lots(id),
  shipment_line_id uuid references supply.shipment_lines(id),
  qty_received numeric(20, 6) not null check (qty_received >= 0),
  qty_damaged numeric(20, 6) not null default 0,
  qty_missing numeric(20, 6) not null default 0
);

create table supply.inspections (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  lot_id uuid not null references supply.lots(id),
  warehouse_id uuid not null references supply.warehouses(id),
  source_type text not null check (source_type in ('receipt', 'production', 'return', 'transfer')),
  source_id uuid,
  status text not null default 'awaiting' check (status in ('awaiting', 'under_testing', 'approved', 'conditional', 'rejected')),
  qty_inspected numeric(20, 6) not null check (qty_inspected > 0),
  qty_accepted numeric(20, 6) not null default 0,
  qty_rejected numeric(20, 6) not null default 0,
  rejection_reason text,
  corrective_action text,
  notes text,
  document_paths text[] not null default '{}',
  decided_by uuid,                          -- always a person: AI never releases a batch
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (brand_id, number),
  check (qty_accepted + qty_rejected <= qty_inspected),
  check (status in ('awaiting', 'under_testing') or decided_by is not null)
);

-- ---------------------------------------------------------------------------
-- Warehouse transfers
-- ---------------------------------------------------------------------------
create table supply.transfers (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  from_warehouse_id uuid not null references supply.warehouses(id),
  to_warehouse_id uuid not null references supply.warehouses(id),
  status text not null default 'draft' check (status in ('draft', 'approved', 'dispatched', 'partially_received', 'received', 'reconciled', 'cancelled')),
  carrier text,
  tracking_number text,
  dispatched_on date,
  expected_arrival date,
  received_on date,
  transport_minor bigint not null default 0 check (transport_minor >= 0),
  responsible_user_id uuid,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, number),
  check (from_warehouse_id <> to_warehouse_id)
);
create table supply.transfer_lines (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  transfer_id uuid not null references supply.transfers(id) on delete cascade,
  item_id uuid not null references supply.items(id),
  lot_id uuid references supply.lots(id),           -- set when dispatched (one row per lot picked)
  qty_requested numeric(20, 6) not null check (qty_requested > 0),
  qty_dispatched numeric(20, 6) not null default 0 check (qty_dispatched >= 0),
  qty_received numeric(20, 6) not null default 0 check (qty_received >= 0),
  qty_damaged numeric(20, 6) not null default 0 check (qty_damaged >= 0),
  qty_missing numeric(20, 6) not null default 0 check (qty_missing >= 0),
  check (qty_received + qty_damaged + qty_missing <= qty_dispatched)
);

-- ---------------------------------------------------------------------------
-- Damage, write-offs, stock counts
-- ---------------------------------------------------------------------------
create table supply.damage_records (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  warehouse_id uuid not null references supply.warehouses(id),
  item_id uuid not null references supply.items(id),
  lot_id uuid not null references supply.lots(id),
  quantity numeric(20, 6) not null check (quantity > 0),
  unit_cost_minor numeric(24, 6),
  reason text not null check (reason in ('broken', 'printing_defect', 'transport_damage', 'expired', 'manufacturing_waste', 'lost',
    'missing_in_transit', 'qc_rejected', 'contaminated', 'other')),
  department text,
  description text,
  evidence_paths text[] not null default '{}',
  recovery_minor bigint not null default 0 check (recovery_minor >= 0),
  status text not null default 'reported' check (status in ('reported', 'approved', 'rejected')),
  disposition text check (disposition in ('write_off', 'return_to_supplier', 'rework', 'dispose')),
  source_type text, source_id uuid,
  reported_by uuid, approved_by uuid, decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (brand_id, number)
);

create table supply.stock_counts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  warehouse_id uuid not null references supply.warehouses(id),
  status text not null default 'open' check (status in ('open', 'approved', 'cancelled')),
  started_by uuid, approved_by uuid, approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (brand_id, number)
);
create table supply.stock_count_lines (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  count_id uuid not null references supply.stock_counts(id) on delete cascade,
  item_id uuid not null references supply.items(id),
  lot_id uuid not null references supply.lots(id),
  expected_qty numeric(20, 6) not null,     -- available balance when the count started
  counted_qty numeric(20, 6) check (counted_qty >= 0),
  reason_code text,
  unique (count_id, lot_id)
);

-- ---------------------------------------------------------------------------
-- Bills of materials and production
-- ---------------------------------------------------------------------------
create table supply.boms (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  item_id uuid not null references supply.items(id) on delete cascade,
  version int not null default 1,
  kind text not null default 'manufacture' check (kind in ('manufacture', 'kit')),   -- kit = bundle, exploded on sale
  status text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  output_qty numeric(20, 6) not null default 1 check (output_qty > 0),
  labor_minutes numeric(10, 2),
  spec_status text not null default 'unverified' check (spec_status in ('unverified', 'sample', 'validated')),
  validated_by uuid, validated_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  unique (item_id, version)
);
create unique index boms_one_active on supply.boms (item_id) where status = 'active';

create table supply.bom_components (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  bom_id uuid not null references supply.boms(id) on delete cascade,
  item_id uuid not null references supply.items(id),
  qty_per_output numeric(20, 6) not null check (qty_per_output > 0),  -- net quantity in the finished unit, base units
  yield_pct numeric(7, 4) not null default 100 check (yield_pct > 0 and yield_pct <= 100), -- raw -> usable
  notes text,
  unique (bom_id, item_id)
);

create table supply.production_orders (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  number text not null,
  item_id uuid not null references supply.items(id),
  bom_id uuid not null references supply.boms(id),
  warehouse_id uuid not null references supply.warehouses(id),
  mode text not null default 'in_house' check (mode in ('in_house', 'outsourced', 'packaging_only', 'repackaging', 'assembly')),
  planned_qty numeric(20, 6) not null check (planned_qty > 0),
  status text not null default 'draft' check (status in ('draft', 'approved', 'materials_reserved', 'in_progress', 'quality_control',
    'released', 'cancelled')),
  planned_start date, planned_end date,
  started_at timestamptz, completed_at timestamptz, released_at timestamptz,
  output_lot_id uuid references supply.lots(id),
  actual_output_qty numeric(20, 6),
  rejected_qty numeric(20, 6),
  labor_minor bigint not null default 0 check (labor_minor >= 0),
  processing_minor bigint not null default 0 check (processing_minor >= 0),
  overhead_minor bigint not null default 0 check (overhead_minor >= 0),
  material_cost_minor bigint,
  responsible_user_id uuid,
  approved_by uuid,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, number)
);
create table supply.production_materials (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  production_order_id uuid not null references supply.production_orders(id) on delete cascade,
  item_id uuid not null references supply.items(id),
  lot_id uuid not null references supply.lots(id),
  qty_planned numeric(20, 6) not null check (qty_planned >= 0),
  qty_reserved numeric(20, 6) not null default 0,
  qty_issued numeric(20, 6) not null default 0,
  qty_consumed numeric(20, 6) not null default 0,
  qty_returned numeric(20, 6) not null default 0,
  unique (production_order_id, lot_id),
  check (qty_consumed + qty_returned <= qty_issued)
);

-- ---------------------------------------------------------------------------
-- Planning inputs
-- ---------------------------------------------------------------------------
create table supply.policies (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  item_id uuid not null references supply.items(id) on delete cascade,
  warehouse_id uuid references supply.warehouses(id) on delete cascade,     -- null = whole brand
  safety_days int check (safety_days between 0 and 365),
  target_cover_days int check (target_cover_days between 1 and 730),
  min_qty numeric(20, 6), max_qty numeric(20, 6),
  reorder_point_override numeric(20, 6),
  lead_days_override int check (lead_days_override >= 0),
  service_level numeric(5, 4) check (service_level > 0 and service_level < 1),
  notes text
);
create unique index policies_uq on supply.policies (item_id, coalesce(warehouse_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Daily demand per sellable item (Shopify orders, verified offline sales, demo history).
create table supply.demand_daily (
  brand_id uuid not null references core.brands(id) on delete cascade,
  item_id uuid not null references supply.items(id) on delete cascade,
  day date not null,
  source text not null check (source in ('shopify', 'offline', 'demo')),
  quantity numeric(20, 6) not null check (quantity >= 0),
  stockout boolean not null default false,  -- item was unavailable that day: excluded from demand averages
  primary key (item_id, day, source)
);

create table supply.forecast_overrides (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  item_id uuid not null references supply.items(id) on delete cascade,
  daily_qty numeric(20, 6) not null check (daily_qty >= 0),
  valid_from date not null, valid_to date,
  reason text not null check (length(reason) >= 3),
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Madvert Profit requests (contract supply.finance.v1). Supply never writes the ledger itself.
-- ---------------------------------------------------------------------------
create table supply.finance_requests (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  contract text not null default 'supply.finance.v1',
  kind text not null check (kind in ('purchase_commitment', 'goods_received', 'production_cost', 'write_off', 'supplier_payment')),
  status text not null default 'pending' check (status in ('pending', 'informational', 'sent', 'accepted', 'rejected', 'cancelled')),
  idempotency_key text not null,
  supplier_id uuid references supply.suppliers(id),
  amount_minor bigint not null check (amount_minor >= 0),
  currency char(3) not null,
  occurred_on date not null,
  source_type text not null,
  source_id uuid not null,
  payload jsonb not null,
  profit_transaction_id uuid references profit.transactions(id),
  error text,
  created_by uuid,
  decided_by uuid, decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (brand_id, idempotency_key)
);
create index on supply.finance_requests (brand_id, status);

-- ---------------------------------------------------------------------------
-- Alerts (deduplicated by key while open)
-- ---------------------------------------------------------------------------
create table supply.alerts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  dedupe_key text not null,
  title text not null,
  why text not null,
  data jsonb not null default '{}'::jsonb,
  recommended_action text,
  due_on date,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index alerts_open_uq on supply.alerts (brand_id, dedupe_key) where status <> 'resolved';

-- ---------------------------------------------------------------------------
-- Row-level security: read for anyone with supply read access to the brand; no direct writes.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['settings', 'counters', 'warehouses', 'locations', 'items', 'item_units', 'suppliers', 'supplier_items',
    'supplier_prices', 'lots', 'lot_links', 'operations', 'movements', 'balances', 'rfqs', 'quotations', 'purchase_orders',
    'purchase_order_lines', 'shipments', 'shipment_lines', 'grns', 'grn_lines', 'inspections', 'transfers', 'transfer_lines',
    'damage_records', 'stock_counts', 'stock_count_lines', 'boms', 'bom_components', 'production_orders', 'production_materials',
    'policies', 'demand_daily', 'forecast_overrides', 'finance_requests', 'alerts', 'role_grants']
  loop
    execute format('alter table supply.%I enable row level security', t);
    execute format('create policy supply_read on supply.%I for select to authenticated using (supply.can(brand_id, ''read''))', t);
  end loop;
end $$;
alter table supply.units enable row level security;
create policy units_read on supply.units for select to authenticated using (true);

grant select on all tables in schema supply to authenticated;
grant all on all tables in schema supply to service_role;
grant usage, select on all sequences in schema supply to service_role;
grant execute on function supply.can(uuid, text, uuid) to authenticated, service_role;
grant execute on function supply.balance_mismatches(uuid) to authenticated, service_role;
revoke execute on function supply.next_number(uuid, text) from authenticated, public;

create trigger t_supply_settings_touch before update on supply.settings for each row execute function core.touch_updated_at();

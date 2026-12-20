-- Madvert Track: orders, fulfillments, shipments, events, tokens, exceptions, couriers, COD,
-- notifications, automations, tracking page themes.

-- ---------------------------------------------------------------------------
-- Canonical status vocabulary (see src/modules/track/status.ts for ranks and rules)
-- ---------------------------------------------------------------------------
create table track.shipment_statuses (
  code text primary key,
  label text not null,
  stage int not null,              -- progress stage used by the customer progress bar (0..5)
  is_terminal boolean not null default false,
  is_exception boolean not null default false
);

insert into track.shipment_statuses (code, label, stage, is_terminal, is_exception) values
  ('order_placed',          'Order placed',                0, false, false),
  ('awaiting_confirmation', 'Awaiting confirmation',       0, false, false),
  ('confirmed',             'Confirmed',                   1, false, false),
  ('processing',            'Processing',                  1, false, false),
  ('packed',                'Packed',                      2, false, false),
  ('ready_for_pickup',      'Ready for courier pickup',    2, false, false),
  ('picked_up',             'Picked up by courier',        3, false, false),
  ('in_transit',            'In transit',                  3, false, false),
  ('at_sorting_facility',   'Arrived at sorting facility', 3, false, false),
  ('out_for_delivery',      'Out for delivery',            4, false, false),
  ('delivery_attempted',    'Delivery attempted',          4, false, true),
  ('delivery_delayed',      'Delivery delayed',            3, false, true),
  ('address_issue',         'Address issue',               4, false, true),
  ('customer_unavailable',  'Customer unavailable',        4, false, true),
  ('delivered',             'Delivered',                   5, true,  false),
  ('return_requested',      'Return requested',            5, false, true),
  ('returning_to_origin',   'Returning to sender',         5, false, true),
  ('returned_to_origin',    'Returned to sender',          5, true,  true),
  ('lost',                  'Lost in transit',             3, true,  true),
  ('damaged',               'Damaged',                     3, false, true),
  ('cancelled',             'Cancelled',                   0, true,  false),
  ('unknown',               'Status unavailable',          0, false, false);

-- ---------------------------------------------------------------------------
-- Orders (Shopify references) and fulfillments
-- ---------------------------------------------------------------------------
create table track.orders (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  store_id uuid references core.stores(id) on delete set null,
  source text not null default 'shopify' check (source in ('shopify', 'manual', 'csv', 'demo')),
  external_id text,                          -- Shopify numeric order id
  order_number text not null,                -- e.g. "#1042" (Shopify order name)
  order_number_normalized text generated always as (lower(regexp_replace(order_number, '[^A-Za-z0-9]', '', 'g'))) stored,
  shopify_customer_id text,
  -- Minimal personal data, kept only for verification and messaging:
  customer_first_name text,
  email_hash text,                           -- sha256(lower(trim(email))) for lookup verification
  phone_hash text,                           -- sha256(last 10 digits of phone) for lookup verification
  phone_last4 text,                          -- masked display only
  contact_email text,                        -- needed for email notifications; cleared by retention job
  contact_phone text,                        -- E.164, needed for WhatsApp; cleared by retention job
  marketing_consent boolean,                 -- from Shopify; transactional messages don't need it
  ship_city text,
  ship_province text,
  ship_country text,
  currency char(3),
  total_amount numeric(14, 2),
  payment_gateway text,
  is_cod boolean not null default false,
  financial_status text,                     -- payment status kept separate from shipment status
  fulfillment_status text,                   -- order-level fulfillment status from Shopify
  order_status text not null default 'open' check (order_status in ('open', 'cancelled', 'closed')),
  cancelled_at timestamptz,
  placed_at timestamptz not null default now(),
  shopify_updated_at timestamptz,            -- used to ignore stale webhook payloads
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, source, external_id)
);
create index on track.orders (brand_id, order_number_normalized);
create index on track.orders (brand_id, placed_at desc);

create table track.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references track.orders(id) on delete cascade,
  external_id text,
  product_id text,
  variant_id text,
  title text not null,
  variant_title text,
  quantity int not null default 1,
  image_url text,
  unique (order_id, external_id)
);

create table track.fulfillments (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  order_id uuid not null references track.orders(id) on delete cascade,
  external_id text,                          -- Shopify fulfillment id
  name text,
  shopify_status text,
  shopify_display_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (order_id, external_id)
);

-- ---------------------------------------------------------------------------
-- Couriers
-- ---------------------------------------------------------------------------
create table track.courier_providers (
  code text primary key,                     -- 'manual', 'generic', 'leopards', 'postex', ...
  name text not null,
  country text,
  integration_status text not null check (integration_status in ('available', 'awaiting_documentation', 'planned')),
  capabilities text[] not null default '{}',
  tracking_url_template text,                -- public courier tracking page, only when documented
  notes text
);

insert into track.courier_providers (code, name, country, integration_status, capabilities, notes) values
  ('manual',     'Manual tracking',          null, 'available', '{manual_events}', 'Staff record events by hand or by CSV.'),
  ('generic',    'Generic aggregator (signed webhook)', null, 'available', '{webhook_events,status_mapping}', 'Any aggregator or middleware posting the documented Madvert Track event format.'),
  ('shopify',    'Shopify fulfillment events', null, 'available', '{webhook_events,polling}', 'Events that a courier app writes to Shopify fulfillments.'),
  ('leopards',   'Leopards Courier', 'PK', 'awaiting_documentation', '{}', 'Requested official API documentation.'),
  ('postex',     'PostEx',           'PK', 'awaiting_documentation', '{}', 'Requested official API documentation.'),
  ('trax',       'Trax',             'PK', 'awaiting_documentation', '{}', 'Requested official API documentation.'),
  ('instaworld', 'Insta World',      'PK', 'awaiting_documentation', '{}', 'Requested official API documentation.'),
  ('tcs',        'TCS',              'PK', 'planned', '{}', null),
  ('mnp',        'M&P',              'PK', 'planned', '{}', null),
  ('blueex',     'BlueEX',           'PK', 'planned', '{}', null),
  ('callcourier','Call Courier',     'PK', 'planned', '{}', null),
  ('dhl',        'DHL',              null, 'planned', '{}', null),
  ('fedex',      'FedEx',            null, 'planned', '{}', null),
  ('ups',        'UPS',              null, 'planned', '{}', null);

create table track.courier_connections (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  provider_code text not null references track.courier_providers(code),
  label text not null,
  status text not null default 'awaiting_credentials'
    check (status in ('awaiting_credentials', 'awaiting_documentation', 'pending_verification', 'verified', 'error', 'disabled')),
  shopify_company_names text[] not null default '{}',   -- Shopify tracking company names that map to this courier
  poll_interval_minutes int not null default 180 check (poll_interval_minutes between 15 and 1440),
  transit_sla_days int not null default 5 check (transit_sla_days between 1 and 60),
  cod_settlement_days int not null default 7 check (cod_settlement_days between 1 and 90),
  config jsonb not null default '{}'::jsonb,
  verified_at timestamptz,
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on track.courier_connections (brand_id);

-- Provider status -> canonical status. Unknown provider codes are never guessed: they map to 'unknown'
-- and raise an "unmapped status" exception for staff to map.
create table track.courier_status_mappings (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid references core.brands(id) on delete cascade,   -- null = platform default for the provider
  provider_code text not null references track.courier_providers(code),
  provider_status text not null,
  canonical_status text not null references track.shipment_statuses(code),
  created_at timestamptz not null default now()
);
create unique index courier_status_mappings_uq on track.courier_status_mappings
  (coalesce(brand_id, '00000000-0000-0000-0000-000000000000'::uuid), provider_code, lower(provider_status));

-- Shopify FulfillmentEventStatus / FulfillmentDisplayStatus values (documented enums, Admin API 2026-10).
insert into track.courier_status_mappings (provider_code, provider_status, canonical_status) values
  ('shopify', 'CONFIRMED', 'confirmed'),
  ('shopify', 'LABEL_PURCHASED', 'packed'),
  ('shopify', 'LABEL_PRINTED', 'packed'),
  ('shopify', 'READY_FOR_PICKUP', 'ready_for_pickup'),
  ('shopify', 'CARRIER_PICKED_UP', 'picked_up'),
  ('shopify', 'PICKED_UP', 'picked_up'),
  ('shopify', 'IN_TRANSIT', 'in_transit'),
  ('shopify', 'OUT_FOR_DELIVERY', 'out_for_delivery'),
  ('shopify', 'ATTEMPTED_DELIVERY', 'delivery_attempted'),
  ('shopify', 'DELAYED', 'delivery_delayed'),
  ('shopify', 'DELIVERED', 'delivered'),
  ('shopify', 'NOT_DELIVERED', 'delivery_attempted'),
  ('shopify', 'CANCELED', 'cancelled'),
  ('shopify', 'FULFILLED', 'confirmed'),
  ('shopify', 'MARKED_AS_FULFILLED', 'confirmed'),
  ('shopify', 'SUBMITTED', 'processing');
-- 'FAILURE' and 'LABEL_VOIDED' are intentionally not mapped: their meaning differs per carrier app.

-- ---------------------------------------------------------------------------
-- Shipments, events, tokens, exceptions, attempts
-- ---------------------------------------------------------------------------
create table track.shipments (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  order_id uuid references track.orders(id) on delete set null,
  fulfillment_id uuid references track.fulfillments(id) on delete set null,
  courier_connection_id uuid references track.courier_connections(id) on delete set null,
  provider_code text not null default 'manual' references track.courier_providers(code),
  courier_name text,                         -- display name (from Shopify tracking company or connection)
  tracking_number text,
  tracking_number_normalized text generated always as (upper(regexp_replace(coalesce(tracking_number, ''), '\s', '', 'g'))) stored,
  courier_tracking_url text,                 -- the carrier's own URL, kept even after write-back
  current_status text not null default 'order_placed' references track.shipment_statuses(code),
  current_status_at timestamptz not null default now(),
  provider_status text,
  estimated_delivery_at timestamptz,
  estimated_delivery_source text check (estimated_delivery_source in ('courier', 'shopify')),  -- never 'guess'
  dispatched_at timestamptz,
  delivered_at timestamptz,
  first_attempt_at timestamptz,
  delivery_attempts int not null default 0,
  last_courier_update_at timestamptz,
  next_refresh_at timestamptz,
  ship_city text,
  cod_amount numeric(14, 2),
  is_demo boolean not null default false,
  created_by text not null default 'system',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One shipment per tracking number per brand, whichever courier/connection it is later linked to.
create unique index shipments_tracking_uq on track.shipments (brand_id, tracking_number_normalized)
  where tracking_number is not null and tracking_number <> '';
create index on track.shipments (brand_id, current_status);
create index on track.shipments (brand_id, created_at desc);
create index on track.shipments (order_id);
create index on track.shipments (next_refresh_at) where next_refresh_at is not null;

create table track.shipment_events (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  shipment_id uuid not null references track.shipments(id) on delete cascade,
  source text not null check (source in ('manual', 'csv', 'shopify', 'courier_api', 'courier_webhook', 'system', 'demo')),
  provider_status text,
  canonical_status text not null references track.shipment_statuses(code),
  description text,
  location text,
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  dedupe_key text not null,
  is_correction boolean not null default false,
  correction_reason text,
  applied boolean not null default false,    -- did this event become the shipment's current status?
  raw jsonb,
  created_by uuid,
  unique (shipment_id, dedupe_key)
);
create index on track.shipment_events (shipment_id, occurred_at desc);

create table track.tracking_tokens (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  order_id uuid references track.orders(id) on delete cascade,
  shipment_id uuid references track.shipments(id) on delete cascade,
  token_hash text not null unique,           -- sha256 of the opaque token; the token itself is never stored in clear
  token_ciphertext text not null,            -- AES-GCM, so the server can rebuild the link for notifications
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz,
  use_count int not null default 0,
  created_at timestamptz not null default now(),
  check (order_id is not null or shipment_id is not null)
);
create unique index tracking_tokens_order_active on track.tracking_tokens (order_id) where revoked_at is null and order_id is not null;

create table track.shipment_exceptions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  shipment_id uuid not null references track.shipments(id) on delete cascade,
  kind text not null check (kind in ('delayed', 'failed_attempt', 'address_issue', 'customer_unavailable', 'returning', 'returned',
                                     'lost', 'damaged', 'stale_tracking', 'unmapped_status', 'courier_api_error', 'cod_overdue')),
  severity text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  message text not null,
  task_type text check (task_type in ('operations', 'returns', 'finance', 'support')),
  assignee_user_id uuid,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text,
  dedupe_key text not null,
  unique (shipment_id, dedupe_key)
);
create index on track.shipment_exceptions (brand_id, status, opened_at desc);

create table track.delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  shipment_id uuid not null references track.shipments(id) on delete cascade,
  event_id uuid references track.shipment_events(id) on delete set null,
  attempted_at timestamptz not null,
  outcome text not null check (outcome in ('failed', 'delivered')),
  reason text,
  unique (shipment_id, attempted_at)
);

-- ---------------------------------------------------------------------------
-- COD settlements. Not a ledger: evidence-backed tracking that exports to Finance OS.
-- ---------------------------------------------------------------------------
create table track.settlement_batches (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  courier_connection_id uuid references track.courier_connections(id) on delete set null,
  reference text not null,
  settled_on date,
  source text not null check (source in ('csv', 'api', 'manual')),
  evidence_path text,                        -- Supabase Storage object path (bucket: settlement-evidence)
  gross_amount numeric(14, 2),
  charges_amount numeric(14, 2),
  net_amount numeric(14, 2),
  line_count int not null default 0,
  imported_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, courier_connection_id, reference)
);

create table track.cod_settlements (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  shipment_id uuid not null unique references track.shipments(id) on delete cascade,
  batch_id uuid references track.settlement_batches(id) on delete set null,
  expected_amount numeric(14, 2) not null check (expected_amount >= 0),
  courier_charges numeric(14, 2) not null default 0,
  deductions numeric(14, 2) not null default 0,
  settled_amount numeric(14, 2) not null default 0,
  settlement_reference text,
  expected_settlement_date date,
  settled_on date,
  status text not null default 'awaiting_delivery'
    check (status in ('awaiting_delivery', 'pending', 'partially_settled', 'settled', 'overdue', 'discrepancy', 'not_applicable')),
  outstanding_amount numeric(14, 2) generated always as (greatest(expected_amount - courier_charges - deductions - settled_amount, 0)) stored,
  discrepancy_amount numeric(14, 2) generated always as (settled_amount - (expected_amount - courier_charges - deductions)) stored,
  notes text,
  exported_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on track.cod_settlements (brand_id, status);

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create table track.notification_templates (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  event text not null check (event in ('order_confirmed', 'order_packed', 'picked_up', 'in_transit', 'out_for_delivery',
                                       'delivery_attempted', 'delivery_delayed', 'address_issue', 'delivered', 'returned_to_origin')),
  channel text not null check (channel in ('email', 'whatsapp', 'staff')),
  enabled boolean not null default false,
  urgent boolean not null default false,      -- urgent messages ignore quiet hours
  subject text,
  body text not null,                         -- plain text with {{placeholders}}; HTML is escaped on render
  whatsapp_template_name text,                -- approved Meta template name
  whatsapp_language text default 'en',
  whatsapp_params text[] not null default '{}',-- ordered placeholder names for the approved template body
  updated_at timestamptz not null default now(),
  unique (brand_id, event, channel)
);

create table track.notification_settings (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  email_from text,
  email_reply_to text,
  quiet_hours_start time default '21:00',
  quiet_hours_end time default '09:00',
  skip_when_shopify_notifies boolean not null default true,  -- avoid duplicate shipping emails
  test_recipients text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table track.notification_jobs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  shipment_id uuid references track.shipments(id) on delete cascade,
  order_id uuid references track.orders(id) on delete cascade,
  event text not null,
  channel text not null,
  idempotency_key text not null unique,       -- brand:shipment:event:channel => one message per milestone
  status text not null default 'queued' check (status in ('queued', 'scheduled', 'sent', 'failed', 'skipped', 'dead')),
  skip_reason text,
  scheduled_for timestamptz not null default now(),
  attempts int not null default 0,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on track.notification_jobs (brand_id, created_at desc);

create table track.notification_logs (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  job_id uuid references track.notification_jobs(id) on delete cascade,
  channel text not null,
  recipient_masked text,
  provider_message_id text,
  outcome text not null check (outcome in ('sent', 'failed', 'skipped')),
  error text,
  created_at timestamptz not null default now()
);
create index on track.notification_logs (brand_id, created_at desc);

create table track.staff_notifications (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  dedupe_key text unique,
  created_at timestamptz not null default now()
);
create index on track.staff_notifications (brand_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Automations
-- ---------------------------------------------------------------------------
create table track.automation_rules (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  rule_key text not null check (rule_key in (
    'import_shopify_orders', 'upsert_shipment_on_tracking', 'normalize_courier_events', 'generate_tracking_link',
    'notify_out_for_delivery', 'task_on_failed_attempt', 'alert_transit_sla', 'refresh_stale_tracking',
    'on_delivered', 'task_on_return', 'alert_cod_overdue', 'alert_courier_api_failure')),
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (brand_id, rule_key)
);

create table track.automation_runs (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  rule_key text not null,
  shipment_id uuid references track.shipments(id) on delete set null,
  outcome text not null check (outcome in ('executed', 'skipped', 'failed')),
  message text,
  created_at timestamptz not null default now()
);
create index on track.automation_runs (brand_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Tracking page configuration (draft / published). Plain data only: no HTML, no scripts.
-- ---------------------------------------------------------------------------
create table track.brand_themes (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  draft jsonb not null default '{}'::jsonb,
  published jsonb not null default '{}'::jsonb,
  published_at timestamptz,
  published_by uuid,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['orders','order_items','fulfillments','courier_connections','courier_status_mappings','shipments',
    'shipment_events','tracking_tokens','shipment_exceptions','delivery_attempts','settlement_batches','cod_settlements',
    'notification_templates','notification_settings','notification_jobs','notification_logs','staff_notifications',
    'automation_rules','automation_runs','brand_themes','courier_providers','shipment_statuses']
  loop
    execute format('alter table track.%I enable row level security', t);
  end loop;
end $$;

create policy ref_read on track.shipment_statuses for select to authenticated using (true);
create policy ref_read on track.courier_providers for select to authenticated using (true);

create policy r on track.orders for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.orders for all to authenticated using (core.can_brand(brand_id, 'operate')) with check (core.can_brand(brand_id, 'operate'));

create policy r on track.order_items for select to authenticated using (exists (select 1 from track.orders o where o.id = order_id and core.can_read_brand(o.brand_id)));
create policy w on track.order_items for all to authenticated
  using (exists (select 1 from track.orders o where o.id = order_id and core.can_brand(o.brand_id, 'operate')))
  with check (exists (select 1 from track.orders o where o.id = order_id and core.can_brand(o.brand_id, 'operate')));

create policy r on track.fulfillments for select to authenticated using (core.can_read_brand(brand_id));

create policy r on track.courier_connections for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.courier_connections for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));

create policy r on track.courier_status_mappings for select to authenticated using (brand_id is null or core.can_read_brand(brand_id));
create policy w on track.courier_status_mappings for all to authenticated using (brand_id is not null and core.can_brand(brand_id, 'operate')) with check (brand_id is not null and core.can_brand(brand_id, 'operate'));

create policy r on track.shipments for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.shipments for all to authenticated using (core.can_brand(brand_id, 'operate')) with check (core.can_brand(brand_id, 'operate'));

create policy r on track.shipment_events for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.shipment_events for insert to authenticated with check (core.can_brand(brand_id, 'operate'));

-- tracking_tokens: server only (no staff policy).

create policy r on track.shipment_exceptions for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.shipment_exceptions for update to authenticated using (core.can_brand(brand_id, 'support')) with check (core.can_brand(brand_id, 'support'));

create policy r on track.delivery_attempts for select to authenticated using (core.can_read_brand(brand_id));

create policy r on track.settlement_batches for select to authenticated using (core.can_brand(brand_id, 'finance') or core.can_brand(brand_id, 'operate'));
create policy w on track.settlement_batches for all to authenticated using (core.can_brand(brand_id, 'finance')) with check (core.can_brand(brand_id, 'finance'));
create policy r on track.cod_settlements for select to authenticated using (core.can_brand(brand_id, 'finance') or core.can_brand(brand_id, 'operate'));
create policy w on track.cod_settlements for all to authenticated using (core.can_brand(brand_id, 'finance')) with check (core.can_brand(brand_id, 'finance'));

create policy r on track.notification_templates for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.notification_templates for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));
create policy r on track.notification_settings for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.notification_settings for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));
create policy r on track.notification_jobs for select to authenticated using (core.can_brand(brand_id, 'support'));
create policy r on track.notification_logs for select to authenticated using (core.can_brand(brand_id, 'support'));
create policy r on track.staff_notifications for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.staff_notifications for update to authenticated using (core.can_read_brand(brand_id)) with check (core.can_read_brand(brand_id));

create policy r on track.automation_rules for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.automation_rules for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));
create policy r on track.automation_runs for select to authenticated using (core.can_read_brand(brand_id));

create policy r on track.brand_themes for select to authenticated using (core.can_read_brand(brand_id));
create policy w on track.brand_themes for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));

grant select, insert, update, delete on all tables in schema track to authenticated;
revoke all on track.tracking_tokens from authenticated;
grant all on all tables in schema track to service_role;
grant usage, select on all sequences in schema track to authenticated, service_role;

create trigger t_orders_touch before update on track.orders for each row execute function core.touch_updated_at();
create trigger t_ful_touch before update on track.fulfillments for each row execute function core.touch_updated_at();
create trigger t_cc_touch before update on track.courier_connections for each row execute function core.touch_updated_at();
create trigger t_ship_touch before update on track.shipments for each row execute function core.touch_updated_at();
create trigger t_cod_touch before update on track.cod_settlements for each row execute function core.touch_updated_at();
create trigger t_nj_touch before update on track.notification_jobs for each row execute function core.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Analytics views (definitions documented in docs/ANALYTICS.md). security_invoker so RLS applies.
-- ---------------------------------------------------------------------------
create view track.v_shipment_facts with (security_invoker = true) as
select
  s.id, s.brand_id, s.order_id, s.provider_code, s.courier_name, s.courier_connection_id,
  coalesce(s.ship_city, o.ship_city) as city,
  s.current_status, st.is_exception, st.is_terminal,
  s.created_at, s.dispatched_at, s.delivered_at, s.first_attempt_at, s.delivery_attempts, s.is_demo,
  case when s.delivered_at is not null and s.dispatched_at is not null
       then extract(epoch from (s.delivered_at - s.dispatched_at)) / 86400.0 end as transit_days,
  (s.current_status = 'delivered' and s.delivery_attempts <= 1) as first_attempt_delivered,
  c.courier_charges
from track.shipments s
join track.shipment_statuses st on st.code = s.current_status
left join track.orders o on o.id = s.order_id
left join track.cod_settlements c on c.shipment_id = s.id;
grant select on track.v_shipment_facts to authenticated, service_role;

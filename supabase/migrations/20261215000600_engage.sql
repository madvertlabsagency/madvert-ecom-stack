-- Madvert Engage: customer relationships, segmentation, retention, consent and support (schema `engage`).
--
-- Engage OWNS: the unified customer record and its identities, contact details, consent ledger, suppression list,
-- segments, duplicate reviews, notes, support tickets and privacy requests. It does NOT copy orders: live orders stay in
-- Madvert Track (`track.orders`) and are linked to a customer through `engage.order_links`. See
-- docs/engage/ENGAGE_ARCHITECTURE.md and docs/engage/CUSTOMER_DATA_OWNERSHIP.md.
--
-- Access: staff read through RLS (engage.can(brand, 'read')); contact details (full email/phone) need 'contact'.
-- There are no write policies for `authenticated`: every write goes through server code that first checks
-- engage.can(brand, capability) with the user's own claims (engageAction), like Supply and Growth.

create schema if not exists engage;
grant usage on schema engage to authenticated, service_role;
revoke all on schema engage from anon;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
create table engage.role_grants (
  brand_id uuid not null references core.brands(id) on delete cascade,
  user_id uuid not null references core.profiles(id) on delete cascade,
  role text not null check (role in ('crm_manager', 'support_lead', 'support_agent', 'retention_marketer', 'influencer_manager', 'analyst')),
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (brand_id, user_id, role)
);

-- Capabilities: read (pseudonymous CRM, metrics); operate (notes, tickets, segments, consent records);
-- approve (duplicate merges, escalation decisions); configure (settings, sync, demo, emergency stop);
-- finance (money figures: spend, lifetime revenue); contact (full email and phone numbers).
create or replace function engage.can(p_brand uuid, p_cap text) returns boolean
language sql stable security definer set search_path = engage, core, pg_temp
as $$
  with r as (select core.brand_role(p_brand) as role)
  select case
    when (select role from r) is null then false
    when (select role from r) in ('owner', 'admin') then true
    when p_cap = 'read' then true
    when (select role from r) = 'operations' and p_cap = 'operate' then true
    when (select role from r) = 'support' and p_cap in ('operate', 'contact') then true
    when (select role from r) = 'finance' and p_cap = 'finance' then true
    else exists (
      select 1 from engage.role_grants g
       where g.brand_id = p_brand and g.user_id = core.current_user_id()
         and case g.role
           when 'crm_manager'        then p_cap in ('operate', 'approve', 'contact', 'finance')
           when 'support_lead'       then p_cap in ('operate', 'approve', 'contact')
           when 'support_agent'      then p_cap in ('operate', 'contact')
           when 'retention_marketer' then p_cap in ('operate', 'finance')
           when 'influencer_manager' then p_cap = 'operate'
           when 'analyst'            then p_cap = 'finance'
           else false end)
  end
$$;

-- ---------------------------------------------------------------------------
-- Settings: lifecycle and RFM thresholds, safety switches
-- ---------------------------------------------------------------------------
create table engage.settings (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  is_demo boolean not null default false,
  currency char(3) not null default 'PKR',
  -- Lifecycle, RFM and segment thresholds (validated in src/modules/engage/rules.ts; documented in CUSTOMER_SEGMENTATION.md)
  rules jsonb not null default '{}'::jsonb,
  -- External messaging stays off until credentials, consent, approved templates and a live test are verified.
  messaging_enabled boolean not null default false,
  automation_emergency_stop boolean not null default false,
  ai_enabled boolean not null default false,
  last_sync_at timestamptz,
  initialized_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table engage.counters (
  brand_id uuid not null references core.brands(id) on delete cascade,
  key text not null,
  next_value bigint not null default 1,
  primary key (brand_id, key)
);
create or replace function engage.next_code(p_brand uuid, p_key text, p_prefix text, p_width int default 5) returns text
language sql as $$
  insert into engage.counters (brand_id, key, next_value) values (p_brand, p_key, 2)
  on conflict (brand_id, key) do update set next_value = engage.counters.next_value + 1
  returning p_prefix || '-' || lpad((next_value - 1)::text, p_width, '0')
$$;

-- ---------------------------------------------------------------------------
-- Customers and identities
-- ---------------------------------------------------------------------------
create table engage.customers (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,                               -- CU-00001, stable and shown everywhere instead of contact details
  display_name text not null check (length(display_name) between 1 and 160),
  first_name text,
  preferred_language text check (preferred_language in ('en', 'ur', 'roman_ur', 'ar', 'other')),
  acquisition_source text not null default 'shopify'
    check (acquisition_source in ('shopify', 'offline', 'whatsapp', 'instagram', 'wholesale', 'marketplace', 'manual', 'demo')),
  is_wholesale boolean not null default false,
  tags text[] not null default '{}',
  city text, province text, country char(2),
  email_masked text,                                -- a***@example.com, safe for any reader
  phone_last4 text,
  status text not null default 'active' check (status in ('active', 'merged', 'redacted')),
  merged_into uuid references engage.customers(id) on delete set null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  redacted_at timestamptz,
  unique (brand_id, code)
);
create index on engage.customers (brand_id, status);

-- Full contact details: separate table so RLS can restrict them to the 'contact' capability.
create table engage.customer_contacts (
  customer_id uuid primary key references engage.customers(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  email text,
  phone text,
  updated_at timestamptz not null default now()
);

-- Deterministic identity keys. A key belongs to exactly one customer per brand; names are never a key.
create table engage.identities (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  customer_id uuid not null references engage.customers(id) on delete cascade,
  kind text not null check (kind in ('shopify_customer_id', 'email_hash', 'phone_hash', 'external')),
  value text not null,
  source text not null default 'shopify',
  created_at timestamptz not null default now(),
  unique (brand_id, kind, value)
);
create index on engage.identities (customer_id);

-- Live orders (Madvert Track) linked to a customer. Orders themselves are never copied.
create table engage.order_links (
  order_id uuid primary key references track.orders(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  customer_id uuid not null references engage.customers(id) on delete cascade,
  matched_by text not null check (matched_by in ('shopify_customer_id', 'email_hash', 'phone_hash', 'new_customer', 'manual')),
  linked_at timestamptz not null default now()
);
create index on engage.order_links (customer_id);

-- Duplicate review: two customers that share a deterministic key or that staff flagged. Never merged automatically.
create table engage.merge_candidates (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  a_id uuid not null references engage.customers(id) on delete cascade,
  b_id uuid not null references engage.customers(id) on delete cascade,
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'merged', 'dismissed')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (a_id <> b_id),
  unique (brand_id, a_id, b_id)
);

create table engage.customer_notes (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  customer_id uuid not null references engage.customers(id) on delete cascade,
  body text not null check (length(body) between 1 and 2000),
  author_id uuid,
  created_at timestamptz not null default now()
);

-- Derived per-customer figures, recomputed from orders by src/modules/engage/stats.ts (never edited by hand).
create table engage.customer_stats (
  customer_id uuid primary key references engage.customers(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  orders int not null default 0,                    -- all orders including cancelled
  valid_orders int not null default 0,              -- not cancelled
  delivered int not null default 0,
  rto int not null default 0,
  cancelled int not null default 0,
  revenue_minor bigint not null default 0,          -- non-cancelled, non-RTO order totals minus refunds (brand currency)
  delivered_revenue_minor bigint not null default 0,
  refund_minor bigint not null default 0,
  first_order_at date,                              -- brand-local calendar days
  last_order_at date,
  last_delivered_at date,
  avg_interval_days numeric(8, 1),                  -- observed mean gap between valid orders (2+ orders)
  expected_next_on date,                            -- last order + observed interval (or product default) — an estimate
  r_score smallint, f_score smallint, m_score smallint,
  rfm_segment text,
  lifecycle text not null default 'prospect' check (lifecycle in ('prospect', 'new', 'returning', 'vip', 'at_risk', 'inactive')),
  risk_score smallint,
  risk_reasons text[] not null default '{}',
  skus text[] not null default '{}',
  other_currency_orders int not null default 0,     -- orders not in the brand currency are counted but not summed
  computed_at timestamptz not null default now()
);
create index on engage.customer_stats (brand_id, lifecycle);

-- ---------------------------------------------------------------------------
-- Consent and suppression
-- ---------------------------------------------------------------------------
-- Append-only ledger. The current state per channel is the latest row (view engage.consent_current).
create table engage.consent_events (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  customer_id uuid not null references engage.customers(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'sms')),
  purpose text not null default 'marketing' check (purpose in ('marketing')),
  status text not null check (status in ('granted', 'denied', 'withdrawn')),
  source text not null check (source in ('shopify', 'staff', 'customer_request', 'import', 'unsubscribe', 'demo')),
  evidence text,                                    -- order number, ticket code, message reference
  recorded_by uuid,
  recorded_at timestamptz not null default now()
);
create index on engage.consent_events (customer_id, channel, recorded_at desc);
create or replace function engage.append_only() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;
create trigger t_consent_append_only before update or delete on engage.consent_events for each row
  when (current_setting('engage.allow_erase', true) is distinct from 'on') execute function engage.append_only();

create view engage.consent_current with (security_invoker = true) as
  select distinct on (customer_id, channel) customer_id, brand_id, channel, status, source, evidence, recorded_at
    from engage.consent_events order by customer_id, channel, recorded_at desc, id desc;

-- Blocks promotional messages to a hashed address/number, whether or not a customer record exists.
create table engage.suppressions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'sms', 'all')),
  value_hash text not null,                         -- email_hash / phone_hash (same functions as Track)
  customer_id uuid references engage.customers(id) on delete set null,
  reason text not null check (reason in ('opt_out', 'bounce', 'complaint', 'legal', 'staff', 'redacted')),
  note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, channel, value_hash)
);

-- ---------------------------------------------------------------------------
-- Segments
-- ---------------------------------------------------------------------------
create table engage.segments (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  key text,                                         -- system segments: first_time, vip, ...; null for custom
  name text not null check (length(name) between 2 and 120),
  description text,
  definition jsonb not null,                        -- validated by src/modules/engage/segments.ts
  marketing_channel text check (marketing_channel in ('email', 'whatsapp', 'sms')),  -- when set, only consented, unsuppressed customers
  is_system boolean not null default false,
  last_count int,
  last_counted_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, name)
);
create unique index on engage.segments (brand_id, key) where key is not null;

-- ---------------------------------------------------------------------------
-- Support tickets
-- ---------------------------------------------------------------------------
create table engage.tickets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,                               -- TK-0001
  customer_id uuid references engage.customers(id) on delete set null,
  order_id uuid references track.orders(id) on delete set null,
  demo_order_id uuid,                               -- demo brands only (engage.demo_orders)
  subject text not null check (length(subject) between 2 and 200),
  category text not null check (category in ('order_status', 'delivery_delay', 'payment_issue', 'missing_parcel', 'damaged_product', 'packaging_issue',
    'product_quality', 'product_usage', 'refund_request', 'return_request', 'subscription', 'general', 'safety_concern')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'open' check (status in ('open', 'pending_customer', 'escalated', 'resolved', 'closed')),
  channel text not null default 'manual' check (channel in ('email', 'whatsapp', 'phone', 'instagram', 'facebook', 'web_chat', 'shopify', 'manual')),
  product_sku text,
  assignee_id uuid references core.profiles(id) on delete set null,
  due_at timestamptz,
  first_response_at timestamptz,
  resolved_at timestamptz,
  reopened_count int not null default 0,
  escalation_reason text,
  needs_approval text check (needs_approval in ('refund', 'replacement', 'compensation')),  -- a person with 'approve' decides
  approval_status text check (approval_status in ('pending', 'approved', 'rejected')),
  approved_by uuid,
  resolution_notes text,
  csat smallint check (csat between 1 and 5),
  is_demo boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, code)
);
create index on engage.tickets (brand_id, status);
create index on engage.tickets (customer_id);

create table engage.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  ticket_id uuid not null references engage.tickets(id) on delete cascade,
  direction text not null check (direction in ('inbound', 'outbound', 'internal')),  -- outbound = reply logged by staff; the ERP does not send it
  body text not null check (length(body) between 1 and 5000),
  evidence_url text,
  author_id uuid,
  created_at timestamptz not null default now()
);
create index on engage.ticket_messages (ticket_id, created_at);

-- ---------------------------------------------------------------------------
-- Sync runs and privacy requests
-- ---------------------------------------------------------------------------
create table engage.sync_runs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null check (kind in ('track_orders', 'stats', 'demo')),
  status text not null check (status in ('running', 'succeeded', 'failed')),
  stats jsonb not null default '{}'::jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table engage.privacy_requests (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null check (kind in ('data_request', 'redact', 'staff_erasure')),
  source text not null check (source in ('shopify_webhook', 'staff')),
  shopify_customer_id text, email_hash text, phone_hash text,
  status text not null default 'received' check (status in ('received', 'completed', 'no_match')),
  affected_customers int not null default 0,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Demo only: fictional orders for a demo brand (a trigger refuses any other brand). Live orders stay in track.orders.
-- ---------------------------------------------------------------------------
create table engage.demo_orders (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  customer_id uuid not null references engage.customers(id) on delete cascade,
  order_ref text not null,
  placed_at timestamptz not null,
  status text not null check (status in ('cancelled', 'in_transit', 'delivered', 'rto')),
  delivered_at timestamptz,
  is_cod boolean not null default true,
  channel text not null default 'online_store',
  total_minor bigint not null check (total_minor >= 0),
  discount_minor bigint not null default 0,
  refund_minor bigint not null default 0,
  discount_code text,
  unique (brand_id, order_ref)
);
create index on engage.demo_orders (customer_id);
create table engage.demo_order_lines (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  demo_order_id uuid not null references engage.demo_orders(id) on delete cascade,
  sku text not null,
  title text not null,
  qty int not null check (qty > 0),
  unit_price_minor bigint not null check (unit_price_minor >= 0)
);
create index on engage.demo_order_lines (demo_order_id);
create or replace function engage.demo_only() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from core.brands where id = new.brand_id and is_demo) then
    raise exception 'engage demo rows are only allowed in a demo brand';
  end if;
  return new;
end $$;
create trigger t_demo_orders_only before insert or update on engage.demo_orders for each row execute function engage.demo_only();
create trigger t_demo_lines_only before insert or update on engage.demo_order_lines for each row execute function engage.demo_only();

-- ---------------------------------------------------------------------------
-- Row-level security: read for anyone with engage read access; contact details need 'contact'; no direct writes.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['role_grants', 'settings', 'counters', 'customers', 'identities', 'order_links', 'merge_candidates', 'customer_notes',
    'customer_stats', 'consent_events', 'suppressions', 'segments', 'tickets', 'ticket_messages', 'sync_runs', 'privacy_requests',
    'demo_orders', 'demo_order_lines']
  loop
    execute format('alter table engage.%I enable row level security', t);
    execute format('create policy engage_read on engage.%I for select to authenticated using (engage.can(brand_id, ''read''))', t);
  end loop;
end $$;
alter table engage.customer_contacts enable row level security;
create policy engage_contact_read on engage.customer_contacts for select to authenticated using (engage.can(brand_id, 'contact'));

grant select on all tables in schema engage to authenticated;
grant all on all tables in schema engage to service_role;
grant execute on function engage.can(uuid, text) to authenticated, service_role;
revoke execute on function engage.next_code(uuid, text, text, int) from authenticated, public;

create trigger t_engage_settings_touch before update on engage.settings for each row execute function core.touch_updated_at();
create trigger t_engage_customers_touch before update on engage.customers for each row execute function core.touch_updated_at();
create trigger t_engage_tickets_touch before update on engage.tickets for each row execute function core.touch_updated_at();
create trigger t_engage_segments_touch before update on engage.segments for each row execute function core.touch_updated_at();

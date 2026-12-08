-- CommerceOS core: tenancy, people, permissions, secrets, audit, jobs, webhooks, sync logs.
-- Shared by every Madvert Ecom Stack module. Madvert Track builds on top of it (see *_track.sql).
--
-- Access model
--   * The application server connects with a privileged Postgres role and, for staff requests,
--     switches to the `authenticated` role with the Supabase JWT claims set (see src/core/db.ts),
--     so every staff query is filtered by the RLS policies below.
--   * Webhooks, jobs, cron and the storefront App Proxy run as the server (no end-user session)
--     and scope every query by brand_id in code.
--   * `anon` gets nothing. Nothing here is exposed through PostgREST (non-public schemas).

create extension if not exists pgcrypto;

create schema if not exists core;
create schema if not exists track;

grant usage on schema core to authenticated, service_role;
grant usage on schema track to authenticated, service_role;
revoke all on schema core from anon;
revoke all on schema track from anon;

-- ---------------------------------------------------------------------------
-- Organizations, brands, people
-- ---------------------------------------------------------------------------
create table core.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table core.brands (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references core.organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  currency char(3) not null default 'PKR',
  timezone text not null default 'Asia/Karachi',
  locale text not null default 'en',
  storefront_url text,
  tracking_page_url text,          -- e.g. https://earthlyelementals.pk/pages/tracking
  support_email text,
  support_phone text,
  support_whatsapp text,
  support_url text,
  return_policy_url text,
  shipping_policy_url text,
  show_powered_by boolean not null default false,
  automations_paused boolean not null default false,   -- emergency stop for every automation
  messaging_enabled boolean not null default false,    -- external email / WhatsApp stay off until verified
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, slug)
);
create index on core.brands (organization_id);

create table core.brand_domains (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  hostname text not null unique check (hostname ~ '^[a-z0-9.-]+$'),
  purpose text not null default 'storefront' check (purpose in ('storefront', 'tracking', 'myshopify')),
  verified_at timestamptz,
  verification_token text not null default encode(gen_random_bytes(16), 'hex'),
  created_at timestamptz not null default now()
);
create index on core.brand_domains (brand_id);

create table core.profiles (
  id uuid primary key,                 -- = auth.users.id
  email text not null,
  full_name text,
  is_platform_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table core.organization_members (
  organization_id uuid not null references core.organizations(id) on delete cascade,
  user_id uuid not null references core.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'operations', 'finance', 'support', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index on core.organization_members (user_id);

-- Optional narrowing: when a member has rows here, they only see these brands.
create table core.brand_members (
  brand_id uuid not null references core.brands(id) on delete cascade,
  user_id uuid not null references core.profiles(id) on delete cascade,
  role text not null check (role in ('admin', 'operations', 'finance', 'support', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (brand_id, user_id)
);
create index on core.brand_members (user_id);

-- ---------------------------------------------------------------------------
-- Integrations and encrypted secrets
-- ---------------------------------------------------------------------------
create table core.stores (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  platform text not null default 'shopify' check (platform in ('shopify')),
  shop_domain text not null unique check (shop_domain ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'),
  display_name text,
  api_version text not null default '2026-10',
  auth_mode text not null default 'client_credentials' check (auth_mode in ('client_credentials', 'authorization_code')),
  granted_scopes text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'verified', 'error', 'disabled')),
  verified_at timestamptz,
  last_error text,
  last_order_sync_at timestamptz,
  writeback_enabled boolean not null default false,       -- write branded URL to Shopify fulfillments
  writeback_tested_at timestamptz,                         -- must be set before writeback can be enabled
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on core.stores (brand_id);

create table core.integration_connections (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null check (kind in ('shopify', 'courier', 'email', 'whatsapp', 'finance')),
  provider text not null,
  label text not null,
  status text not null default 'awaiting_credentials'
    check (status in ('awaiting_credentials', 'awaiting_documentation', 'pending_verification', 'verified', 'error', 'disabled')),
  config jsonb not null default '{}'::jsonb,               -- non-secret settings only
  verified_at timestamptz,
  last_checked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on core.integration_connections (brand_id, kind);

-- AES-256-GCM ciphertext produced by the server (src/core/crypto.ts). Never readable by staff roles.
create table core.integration_secrets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  owner_kind text not null check (owner_kind in ('store', 'connection')),
  owner_id uuid not null,
  name text not null,
  ciphertext text not null,
  expires_at timestamptz,
  rotated_at timestamptz not null default now(),
  unique (owner_kind, owner_id, name)
);

-- ---------------------------------------------------------------------------
-- Audit, webhooks, jobs, sync logs, rate limits
-- ---------------------------------------------------------------------------
create table core.audit_logs (
  id bigint generated always as identity primary key,
  organization_id uuid references core.organizations(id) on delete cascade,
  brand_id uuid references core.brands(id) on delete cascade,
  actor_user_id uuid,
  actor_kind text not null default 'user' check (actor_kind in ('user', 'system', 'webhook', 'customer')),
  action text not null,
  entity_type text,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on core.audit_logs (brand_id, created_at desc);
create index on core.audit_logs (organization_id, created_at desc);

create table core.webhook_events (
  id uuid primary key default gen_random_uuid(),
  source text not null,                 -- 'shopify' | 'courier:<provider>'
  brand_id uuid references core.brands(id) on delete cascade,
  topic text not null,
  external_id text not null,            -- X-Shopify-Webhook-Id or provider delivery id
  shop_domain text,
  payload jsonb not null,
  signature_valid boolean not null,
  status text not null default 'received' check (status in ('received', 'processing', 'processed', 'ignored', 'failed')),
  attempts int not null default 0,
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (source, external_id)
);
create index on core.webhook_events (brand_id, received_at desc);
create index on core.webhook_events (status) where status in ('received', 'failed');

create table core.background_jobs (
  id bigint generated always as identity primary key,
  brand_id uuid references core.brands(id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text unique,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled')),
  priority int not null default 100,
  attempts int not null default 0,
  max_attempts int not null default 6,
  run_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index background_jobs_ready on core.background_jobs (priority, run_at) where status = 'queued';
create index on core.background_jobs (brand_id, created_at desc);
create index on core.background_jobs (status, updated_at desc);

-- Claim up to n jobs atomically. Stale 'running' jobs (worker died) are reclaimed after 10 minutes.
create or replace function core.claim_jobs(p_worker text, p_limit int)
returns setof core.background_jobs
language sql
as $$
  with picked as (
    select id from core.background_jobs
    where (status = 'queued' and run_at <= now())
       or (status = 'running' and locked_at < now() - interval '10 minutes')
    order by priority, run_at
    limit p_limit
    for update skip locked
  )
  update core.background_jobs j
     set status = 'running', locked_at = now(), locked_by = p_worker, attempts = j.attempts + 1, updated_at = now()
    from picked
   where j.id = picked.id
  returning j.*;
$$;

create table core.synchronization_logs (
  id bigint generated always as identity primary key,
  brand_id uuid references core.brands(id) on delete cascade,
  integration text not null,             -- 'shopify' | 'courier:<provider>' | ...
  operation text not null,               -- 'order_import' | 'tracking_refresh' | 'verify' | ...
  status text not null check (status in ('started', 'succeeded', 'partial', 'failed')),
  items_processed int not null default 0,
  items_failed int not null default 0,
  message text,
  details jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on core.synchronization_logs (brand_id, started_at desc);

create table core.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (bucket, window_start)
);

-- Fixed-window counter. Returns true when the call is allowed.
create or replace function core.rate_limit_hit(p_bucket text, p_window_seconds int, p_max int)
returns boolean
language plpgsql
as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n int;
begin
  insert into core.rate_limits (bucket, window_start, hits) values (p_bucket, w, 1)
  on conflict (bucket, window_start) do update set hits = core.rate_limits.hits + 1
  returning hits into n;
  return n <= p_max;
end;
$$;

-- ---------------------------------------------------------------------------
-- Authorization helpers (used by RLS). security definer so they can read membership tables.
-- ---------------------------------------------------------------------------
create or replace function core.current_user_id() returns uuid
language sql stable
as $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;

create or replace function core.org_role(p_org uuid) returns text
language sql stable security definer set search_path = core, pg_temp
as $$
  select role from core.organization_members where organization_id = p_org and user_id = core.current_user_id()
$$;

create or replace function core.brand_role(p_brand uuid) returns text
language sql stable security definer set search_path = core, pg_temp
as $$
  select case
    when om.role in ('owner', 'admin') then om.role
    when exists (select 1 from core.brand_members x where x.user_id = om.user_id
                   and x.brand_id in (select id from core.brands where organization_id = b.organization_id))
      then (select bm.role from core.brand_members bm where bm.brand_id = b.id and bm.user_id = om.user_id)
    else om.role
  end
  from core.brands b
  join core.organization_members om on om.organization_id = b.organization_id and om.user_id = core.current_user_id()
  where b.id = p_brand
$$;

create or replace function core.can_read_brand(p_brand uuid) returns boolean
language sql stable
as $$ select core.brand_role(p_brand) is not null $$;

-- p_need: 'manage' (owner/admin), 'operate' (+operations), 'finance' (+finance), 'support' (+support)
create or replace function core.can_brand(p_brand uuid, p_need text) returns boolean
language sql stable
as $$
  select case p_need
    when 'manage'  then core.brand_role(p_brand) in ('owner', 'admin')
    when 'operate' then core.brand_role(p_brand) in ('owner', 'admin', 'operations')
    when 'finance' then core.brand_role(p_brand) in ('owner', 'admin', 'finance')
    when 'support' then core.brand_role(p_brand) in ('owner', 'admin', 'operations', 'support')
    else false end
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table core.organizations enable row level security;
alter table core.brands enable row level security;
alter table core.brand_domains enable row level security;
alter table core.profiles enable row level security;
alter table core.organization_members enable row level security;
alter table core.brand_members enable row level security;
alter table core.stores enable row level security;
alter table core.integration_connections enable row level security;
alter table core.integration_secrets enable row level security;
alter table core.audit_logs enable row level security;
alter table core.webhook_events enable row level security;
alter table core.background_jobs enable row level security;
alter table core.synchronization_logs enable row level security;
alter table core.rate_limits enable row level security;

create policy org_read on core.organizations for select to authenticated using (core.org_role(id) is not null);
create policy org_update on core.organizations for update to authenticated using (core.org_role(id) in ('owner', 'admin'));

create policy brand_read on core.brands for select to authenticated using (core.can_read_brand(id));
create policy brand_insert on core.brands for insert to authenticated with check (core.org_role(organization_id) in ('owner', 'admin'));
create policy brand_update on core.brands for update to authenticated using (core.can_brand(id, 'manage')) with check (core.can_brand(id, 'manage'));

create policy domain_read on core.brand_domains for select to authenticated using (core.can_read_brand(brand_id));
create policy domain_write on core.brand_domains for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));

create policy profile_self on core.profiles for select to authenticated using (
  id = core.current_user_id()
  or exists (select 1 from core.organization_members a join core.organization_members b on a.organization_id = b.organization_id
             where a.user_id = core.current_user_id() and b.user_id = core.profiles.id));
create policy profile_self_update on core.profiles for update to authenticated using (id = core.current_user_id()) with check (id = core.current_user_id() and is_platform_admin = false);

create policy om_read on core.organization_members for select to authenticated using (core.org_role(organization_id) is not null);
create policy om_write on core.organization_members for all to authenticated
  using (core.org_role(organization_id) in ('owner', 'admin'))
  with check (core.org_role(organization_id) in ('owner', 'admin') and (role <> 'owner' or core.org_role(organization_id) = 'owner'));

create policy bm_read on core.brand_members for select to authenticated using (core.can_read_brand(brand_id));
create policy bm_write on core.brand_members for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));

create policy store_read on core.stores for select to authenticated using (core.can_read_brand(brand_id));
create policy store_write on core.stores for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));

create policy conn_read on core.integration_connections for select to authenticated using (core.can_read_brand(brand_id));
create policy conn_write on core.integration_connections for all to authenticated using (core.can_brand(brand_id, 'manage')) with check (core.can_brand(brand_id, 'manage'));

-- integration_secrets: no policy for authenticated => staff can never read ciphertext; only the server role.

create policy audit_read on core.audit_logs for select to authenticated using (
  (brand_id is not null and core.can_brand(brand_id, 'manage'))
  or (brand_id is null and core.org_role(organization_id) in ('owner', 'admin')));

create policy webhook_read on core.webhook_events for select to authenticated using (brand_id is not null and core.can_brand(brand_id, 'manage'));
create policy jobs_read on core.background_jobs for select to authenticated using (brand_id is not null and core.can_brand(brand_id, 'operate'));
create policy sync_read on core.synchronization_logs for select to authenticated using (brand_id is not null and core.can_read_brand(brand_id));

grant select, insert, update, delete on all tables in schema core to authenticated;
revoke all on core.integration_secrets from authenticated;
revoke all on core.rate_limits from authenticated;
grant all on all tables in schema core to service_role;
grant usage, select on all sequences in schema core to authenticated, service_role;
grant execute on all functions in schema core to authenticated, service_role;
revoke execute on function core.claim_jobs(text, int) from authenticated;
revoke execute on function core.rate_limit_hit(text, int, int) from authenticated;

create or replace function core.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create trigger t_org_touch before update on core.organizations for each row execute function core.touch_updated_at();
create trigger t_brand_touch before update on core.brands for each row execute function core.touch_updated_at();
create trigger t_store_touch before update on core.stores for each row execute function core.touch_updated_at();
create trigger t_conn_touch before update on core.integration_connections for each row execute function core.touch_updated_at();
create trigger t_job_touch before update on core.background_jobs for each row execute function core.touch_updated_at();

-- Audit writes go through this function so staff sessions can append (never edit or delete) entries,
-- and the actor is taken from the verified JWT claims whenever there is one (cannot be spoofed).
create or replace function core.write_audit(p_org uuid, p_brand uuid, p_actor uuid, p_kind text, p_action text,
  p_entity_type text, p_entity_id text, p_details jsonb)
returns void
language sql security definer set search_path = core, pg_temp
as $$
  insert into core.audit_logs (organization_id, brand_id, actor_user_id, actor_kind, action, entity_type, entity_id, details)
  values (coalesce(p_org, (select organization_id from core.brands where id = p_brand)), p_brand,
          coalesce(core.current_user_id(), p_actor),
          case when core.current_user_id() is not null then 'user' else p_kind end,
          p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb))
$$;
grant execute on function core.write_audit(uuid, uuid, uuid, text, text, text, text, jsonb) to authenticated, service_role;

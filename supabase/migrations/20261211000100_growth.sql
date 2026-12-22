-- Madvert Growth: marketing intelligence (advertising, creatives, experiments, funnel, CRO, planning, alerts).
--
-- Builds on core (brands, members, audit, integration connections and encrypted secrets) and reads Profit (product
-- costs, marketing expenses), Supply (stock and replenishment) and Track (orders, deliveries, RTO, COD) without copying
-- them. Owns everything in schema `growth`. See docs/marketing/MARKETING_ARCHITECTURE.md.
--
-- Money: bigint minor units. Advertising spend keeps the account currency amount AND the brand-currency amount with
-- the exact rate used, so multi-currency accounts never get summed in the wrong currency.
-- Access: staff read through RLS (growth.can(brand, 'read')). There are no write policies for `authenticated`:
-- every write goes through server code that first checks growth.can(brand, capability) with the user's own claims.

create schema if not exists growth;
grant usage on schema growth to authenticated, service_role;
revoke all on schema growth from anon;

-- Advertising and analytics connections reuse core.integration_connections (one connection table for the ERP).
alter table core.integration_connections drop constraint if exists integration_connections_kind_check;
alter table core.integration_connections add constraint integration_connections_kind_check
  check (kind in ('shopify', 'courier', 'email', 'whatsapp', 'finance', 'advertising', 'analytics', 'reporting'));

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
create table growth.role_grants (
  brand_id uuid not null references core.brands(id) on delete cascade,
  user_id uuid not null references core.profiles(id) on delete cascade,
  role text not null check (role in ('marketing_manager', 'media_buyer', 'creative_strategist', 'content_producer', 'analyst')),
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (brand_id, user_id, role)
);

-- Capabilities: read; operate (creatives, briefs, tests, plans, CRO, research); approve (creative compliance, campaign
-- change proposals); configure (integrations, settings, demo); finance (see costs, contribution and profit figures).
create or replace function growth.can(p_brand uuid, p_cap text) returns boolean
language sql stable security definer set search_path = growth, core, pg_temp
as $$
  with r as (select core.brand_role(p_brand) as role)
  select case
    when (select role from r) is null then false
    when (select role from r) in ('owner', 'admin') then true
    when p_cap = 'read' then true
    when (select role from r) = 'operations' and p_cap = 'operate' then true
    when (select role from r) = 'finance' and p_cap = 'finance' then true
    else exists (
      select 1 from growth.role_grants g
       where g.brand_id = p_brand and g.user_id = core.current_user_id()
         and case g.role
           when 'marketing_manager'   then p_cap in ('operate', 'approve', 'finance')
           when 'media_buyer'         then p_cap in ('operate', 'finance')
           when 'creative_strategist' then p_cap = 'operate'
           when 'content_producer'    then p_cap = 'operate'
           else false end)
  end
$$;

-- ---------------------------------------------------------------------------
-- Settings: targets, rule thresholds, AI and safety switches
-- ---------------------------------------------------------------------------
create table growth.settings (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  is_demo boolean not null default false,
  currency char(3) not null default 'PKR',
  -- unit-economics assumptions used when a fact is not available from Profit or Track (documented in MARKETING_METRICS.md)
  ad_tax_bp int not null default 0 check (ad_tax_bp between 0 and 10000),             -- tax charged on top of ad spend
  payment_fee_bp int not null default 0 check (payment_fee_bp between 0 and 10000),    -- on prepaid revenue
  cod_fee_bp int not null default 0 check (cod_fee_bp between 0 and 10000),            -- courier COD handling on collected cash
  default_courier_cost_minor bigint not null default 0 check (default_courier_cost_minor >= 0),
  default_rto_cost_minor bigint not null default 0 check (default_rto_cost_minor >= 0),
  default_packaging_cost_minor bigint not null default 0 check (default_packaging_cost_minor >= 0),
  damage_rate_bp int not null default 0 check (damage_rate_bp between 0 and 10000),
  monthly_opex_minor bigint not null default 0 check (monthly_opex_minor >= 0),        -- used when Profit has no opex yet
  -- targets
  target_cpa_minor bigint, target_roas_bp int, target_mer_bp int, monthly_ad_budget_minor bigint, monthly_revenue_target_minor bigint,
  -- classification and alert thresholds (see docs/marketing/MARKETING_METRICS.md)
  min_spend_minor bigint not null default 500000 check (min_spend_minor >= 0),
  min_conversions int not null default 10 check (min_conversions >= 0),
  min_days int not null default 5 check (min_days between 1 and 90),
  fatigue jsonb not null default '{}'::jsonb,
  alert_rules jsonb not null default '{}'::jsonb,
  health_weights jsonb not null default '{}'::jsonb,
  -- AI (shared ERP budget with Profit: usage of both departments counts against the lower of the two budgets)
  ai_enabled boolean not null default false,
  ai_monthly_budget_cents bigint,
  ai_model text,
  -- external write safety: off by default; even when on, every change needs an approved proposal
  live_writes_enabled boolean not null default false,
  emergency_stop boolean not null default false,
  initialized_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Advertising: accounts, campaigns, ad sets, ads, daily insights
-- ---------------------------------------------------------------------------
create table growth.ad_accounts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  provider text not null check (provider in ('meta', 'google_ads', 'tiktok', 'manual')),
  external_id text not null,                -- act_123 / customer id; demo ids start with DEMO-
  name text not null,
  currency char(3) not null,
  timezone text,
  market char(2),
  connection_id uuid references core.integration_connections(id) on delete set null,
  status text not null default 'awaiting_credentials'
    check (status in ('awaiting_credentials', 'pending_verification', 'connected', 'error', 'disabled', 'demo', 'csv')),
  fx_to_brand numeric(20, 10),              -- last confirmed rate account currency -> brand currency (manual, documented)
  max_daily_budget_minor bigint,            -- hard cap for any approved budget proposal (account currency)
  writes_disabled boolean not null default true,
  verified_at timestamptz,
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (brand_id, provider, external_id)
);

create table growth.campaigns (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  ad_account_id uuid not null references growth.ad_accounts(id) on delete cascade,
  external_id text not null,
  name text not null,
  channel text not null default 'meta' check (channel in ('meta', 'google_ads', 'tiktok', 'other')),
  campaign_type text,                       -- google: search/shopping/pmax/display/video
  objective text,
  status text,
  optimization_event text,
  attribution_setting text,
  daily_budget_minor bigint,
  profit_product_id uuid references profit.products(id) on delete set null,   -- main product promoted (optional)
  product_sku text,
  market char(2),
  utm_campaign text,
  started_on date,
  stopped_on date,
  notes text,
  updated_at timestamptz not null default now(),
  unique (ad_account_id, external_id)
);
create index on growth.campaigns (brand_id);

create table growth.ad_sets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  campaign_id uuid not null references growth.campaigns(id) on delete cascade,
  external_id text not null,
  name text not null,
  status text,
  optimization_goal text,
  audience text,
  daily_budget_minor bigint,
  unique (campaign_id, external_id)
);

-- Creative library (one asset can run in many ads; it is never duplicated per campaign)
create table growth.hooks (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  text text not null check (length(text) between 2 and 400),
  hook_type text,                           -- question, pain point, curiosity, demonstration, social proof ...
  language text not null default 'en',
  notes text,
  created_at timestamptz not null default now(),
  unique (brand_id, text)
);
create table growth.angles (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  name text not null check (length(name) between 2 and 160),
  description text,
  awareness_stage text check (awareness_stage in ('unaware', 'problem_aware', 'solution_aware', 'product_aware', 'most_aware')),
  created_at timestamptz not null default now(),
  unique (brand_id, name)
);

create table growth.creatives (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,                       -- CR-0001
  name text not null check (length(name) between 1 and 200),
  format text not null check (format in ('static', 'video', 'ugc_video', 'demo_video', 'photo', 'motion', 'carousel', 'educational', 'testimonial', 'lifestyle', 'landing_asset')),
  product_sku text,
  profit_product_id uuid references profit.products(id) on delete set null,
  duration_s int check (duration_s between 0 and 3600),
  aspect_ratio text,
  language text not null default 'en' check (language in ('en', 'ur', 'roman_ur', 'ar', 'other')),
  target_audience text,
  awareness_stage text check (awareness_stage in ('unaware', 'problem_aware', 'solution_aware', 'product_aware', 'most_aware')),
  hook_id uuid references growth.hooks(id) on delete set null,
  angle_id uuid references growth.angles(id) on delete set null,
  offer text,
  cta text,
  creator text,
  production_cost_minor bigint check (production_cost_minor >= 0),
  created_on date,
  published_on date,
  asset_url text,                           -- Google Drive / storage link (never a public bucket with customer data)
  thumbnail_url text,
  storage_path text,
  tags text[] not null default '{}',
  collection text,
  approval_status text not null default 'draft' check (approval_status in ('draft', 'in_review', 'approved', 'rejected', 'archived')),
  compliance jsonb not null default '{}'::jsonb,   -- checklist answers {no_medical_claims: true, ...}
  approved_by uuid, approved_at timestamptz,
  usage_rights text,                        -- for creator content: none / organic / paid_until:YYYY-MM-DD
  current_version int not null default 1,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, code)
);
create index on growth.creatives (brand_id, approval_status);

create table growth.creative_versions (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  creative_id uuid not null references growth.creatives(id) on delete cascade,
  version int not null,
  asset_url text,
  change_note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (creative_id, version)
);

create table growth.ads (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  campaign_id uuid not null references growth.campaigns(id) on delete cascade,
  ad_set_id uuid references growth.ad_sets(id) on delete set null,
  external_id text not null,
  name text not null,
  status text,
  creative_id uuid references growth.creatives(id) on delete set null,
  external_creative_id text,
  landing_url text,
  started_on date,
  unique (campaign_id, external_id)
);
create index on growth.ads (creative_id);

-- One row per entity per day per source. Upserted, so re-importing a day (attribution refresh, CSV re-upload) replaces it.
create table growth.insights_daily (
  brand_id uuid not null references core.brands(id) on delete cascade,
  level text not null check (level in ('campaign', 'ad')),
  entity_id uuid not null,                  -- growth.campaigns.id or growth.ads.id
  campaign_id uuid not null references growth.campaigns(id) on delete cascade,
  day date not null,
  source text not null check (source in ('api', 'csv', 'demo')),
  currency char(3) not null,                -- account currency
  spend_minor bigint not null default 0 check (spend_minor >= 0),
  fx_rate numeric(20, 10) not null default 1 check (fx_rate > 0),
  spend_brand_minor bigint not null default 0 check (spend_brand_minor >= 0),
  impressions bigint not null default 0, reach bigint, clicks bigint not null default 0, link_clicks bigint not null default 0,
  outbound_clicks bigint, landing_page_views bigint, add_to_cart bigint, initiate_checkout bigint,
  purchases numeric(14, 2) not null default 0,               -- platform-attributed (can be fractional for some models)
  purchase_value_minor bigint not null default 0,            -- platform-attributed, account currency
  purchase_value_brand_minor bigint not null default 0,
  video_plays bigint, video_p25 bigint, video_p50 bigint, video_p75 bigint, video_p100 bigint,
  engagements bigint,
  attribution_setting text,
  synced_at timestamptz not null default now(),
  primary key (level, entity_id, day)
);
create index on growth.insights_daily (brand_id, day);
create index on growth.insights_daily (campaign_id, day);

create table growth.insight_breakdowns (
  brand_id uuid not null references core.brands(id) on delete cascade,
  campaign_id uuid not null references growth.campaigns(id) on delete cascade,
  period_start date not null, period_end date not null,
  dimension text not null check (dimension in ('placement', 'platform', 'device', 'country', 'region', 'age', 'gender', 'age_gender', 'search_term', 'keyword')),
  value text not null,
  spend_brand_minor bigint not null default 0, impressions bigint not null default 0, clicks bigint not null default 0,
  purchases numeric(14, 2) not null default 0, purchase_value_brand_minor bigint not null default 0,
  primary key (campaign_id, period_start, period_end, dimension, value)
);

-- ---------------------------------------------------------------------------
-- Order attribution (live): links Track's order to a channel and campaign. Amounts are read from Track/Profit.
-- ---------------------------------------------------------------------------
create table growth.order_attribution (
  order_id uuid primary key references track.orders(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  channel text not null check (channel in ('meta', 'google_ads', 'tiktok', 'email', 'influencer', 'affiliate', 'organic_search', 'organic_social', 'direct', 'referral', 'unknown')),
  campaign_id uuid references growth.campaigns(id) on delete set null,
  utm_source text, utm_medium text, utm_campaign text, utm_content text, discount_code text,
  is_new_customer boolean,
  method text not null default 'utm' check (method in ('utm', 'discount_code', 'manual', 'shopify_journey')),
  created_at timestamptz not null default now()
);

-- Demo only: fictional orders for a demo brand. A trigger refuses rows for any brand not flagged is_demo, so this can
-- never hold or shadow real orders (those stay in track.orders).
create table growth.demo_orders (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  order_ref text not null,
  day date not null,
  product_sku text not null,
  qty int not null default 1 check (qty > 0),
  gross_minor bigint not null check (gross_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  shipping_charged_minor bigint not null default 0,
  channel text not null,
  campaign_id uuid references growth.campaigns(id) on delete set null,
  creative_id uuid references growth.creatives(id) on delete set null,
  customer_key text not null,               -- pseudonymous (C00042), never a name, email or phone
  is_new_customer boolean not null,
  is_cod boolean not null default true,
  market char(2) not null default 'PK',
  status text not null check (status in ('cancelled', 'in_transit', 'delivered', 'rto')),
  courier_cost_minor bigint not null default 0,
  rto_cost_minor bigint not null default 0,
  refund_minor bigint not null default 0,
  collected_minor bigint not null default 0,
  landing_page text,
  device text,
  unique (brand_id, order_ref)
);
create index on growth.demo_orders (brand_id, day);
create or replace function growth.demo_only() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from core.brands where id = new.brand_id and is_demo) then
    raise exception 'growth demo rows are only allowed in a demo brand';
  end if;
  return new;
end $$;
create trigger t_demo_orders_only before insert or update on growth.demo_orders for each row execute function growth.demo_only();

-- ---------------------------------------------------------------------------
-- Website: funnel (Shopify and GA4 kept apart), landing pages, SEO, email, influencers
-- ---------------------------------------------------------------------------
create table growth.funnel_daily (
  brand_id uuid not null references core.brands(id) on delete cascade,
  source text not null check (source in ('shopify', 'ga4', 'demo_shopify', 'demo_ga4', 'csv')),
  day date not null,
  dimension text not null default 'all',     -- all / device / landing_page / channel / market / product / visitor_type
  value text not null default 'all',
  sessions bigint not null default 0, product_views bigint not null default 0, add_to_cart bigint not null default 0,
  begin_checkout bigint not null default 0, purchases bigint not null default 0,
  revenue_minor bigint not null default 0,
  synced_at timestamptz not null default now(),
  primary key (brand_id, source, day, dimension, value)
);

create table growth.page_speed (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  url text not null,
  strategy text not null check (strategy in ('mobile', 'desktop')),
  performance_score int, lcp_ms int, cls numeric(6, 3), inp_ms int, tbt_ms int,
  source text not null check (source in ('pagespeed_api', 'manual', 'demo')),
  measured_at timestamptz not null default now()
);

create table growth.seo_daily (
  brand_id uuid not null references core.brands(id) on delete cascade,
  source text not null check (source in ('search_console', 'csv', 'demo')),
  day date not null,
  query text not null default '', page text not null default '', device text not null default 'all', country text not null default 'all',
  clicks bigint not null default 0, impressions bigint not null default 0, position numeric(8, 2),
  primary key (brand_id, source, day, query, page, device, country)
);

create table growth.email_stats (
  brand_id uuid not null references core.brands(id) on delete cascade,
  provider text not null,                   -- shopify_messaging / klaviyo / omnisend / brevo / mailchimp / csv / demo
  kind text not null check (kind in ('campaign', 'flow')),
  external_id text not null,
  name text not null,
  flow_type text,                           -- welcome / abandoned_checkout / post_purchase / education / replenishment / winback
  period_start date not null, period_end date not null,
  sent bigint not null default 0, delivered bigint not null default 0, clicks bigint not null default 0, opens bigint,
  conversions bigint not null default 0, attributed_revenue_minor bigint not null default 0, unsubscribes bigint not null default 0,
  cost_minor bigint not null default 0,
  primary key (brand_id, provider, kind, external_id, period_start)
);

create table growth.influencer_deals (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  creator text not null,
  platform text,
  deal_type text not null check (deal_type in ('paid', 'gifting', 'affiliate', 'hybrid')),
  product_sku text,
  content_format text,
  discount_code text,
  fee_minor bigint not null default 0, gifted_cost_minor bigint not null default 0, shipping_minor bigint not null default 0, commission_bp int not null default 0,
  start_on date, end_on date,
  usage_rights text,
  creative_id uuid references growth.creatives(id) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Creative operations: briefs, production pipeline, tests and growth experiments
-- ---------------------------------------------------------------------------
create table growth.briefs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,
  title text not null,
  product_sku text,
  market char(2) not null default 'PK',
  language text not null default 'en',
  persona text, awareness_stage text, angle text, hooks text[] not null default '{}', format text, offer text, cta text,
  objective text,
  body jsonb not null default '{}'::jsonb,  -- {script, shot_list[], copy[], storyboard[], references[], creator_requirements}
  compliance jsonb not null default '{}'::jsonb,
  source text not null default 'manual' check (source in ('manual', 'template', 'ai')),
  status text not null default 'draft' check (status in ('draft', 'in_review', 'approved', 'rejected', 'in_production', 'done')),
  approved_by uuid, approved_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, code)
);

create table growth.production_tasks (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  title text not null,
  stage text not null default 'idea' check (stage in ('idea', 'research', 'brief', 'script', 'design_recording', 'editing', 'review', 'approved', 'ready_to_test', 'live', 'analyzed')),
  brief_id uuid references growth.briefs(id) on delete set null,
  creative_id uuid references growth.creatives(id) on delete set null,
  campaign_id uuid references growth.campaigns(id) on delete set null,
  assignee text,
  due_on date,
  product_sku text,
  budget_minor bigint,
  instructions text,
  required_assets text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table growth.production_events (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  task_id uuid not null references growth.production_tasks(id) on delete cascade,
  from_stage text, to_stage text, note text,
  user_id uuid,
  created_at timestamptz not null default now()
);

create table growth.experiments (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,
  kind text not null check (kind in ('creative', 'landing_page', 'pricing', 'bundle', 'shipping_offer', 'checkout', 'email', 'influencer', 'positioning', 'offer')),
  test_variable text,                       -- hook / angle / offer / format / length / visual / creator / landing_page / cta / positioning
  design text not null default 'controlled' check (design in ('controlled', 'observational')),
  title text not null,
  hypothesis text not null,
  product_sku text, target_customer text, awareness_stage text, angle text, hook text, format text, offer text,
  baseline text, proposed_change text,
  primary_metric text not null check (primary_metric in ('ctr', 'cvr', 'cpa', 'roas', 'aov', 'contribution', 'hook_rate')),
  guardrails text,
  budget_minor bigint,
  start_on date, end_on date,
  min_conversions_per_variant int not null default 30,
  min_spend_per_variant_minor bigint not null default 0,
  confidence_required numeric(4, 3) not null default 0.95,
  expected_impact text,
  status text not null default 'planned' check (status in ('planned', 'running', 'completed', 'stopped')),
  result text check (result in ('winner', 'no_difference', 'inconclusive', 'loser')),
  winner_variant_id uuid,
  learning text, decision text, next_action text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, code)
);
create table growth.experiment_variants (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  experiment_id uuid not null references growth.experiments(id) on delete cascade,
  name text not null,
  is_control boolean not null default false,
  creative_id uuid references growth.creatives(id) on delete set null,
  description text,
  -- results: entered or filled from linked ads' insights
  spend_minor bigint not null default 0, impressions bigint not null default 0, clicks bigint not null default 0,
  sessions bigint not null default 0, conversions bigint not null default 0, revenue_minor bigint not null default 0,
  unique (experiment_id, name)
);

-- ---------------------------------------------------------------------------
-- CRO, tracking health, UTM links
-- ---------------------------------------------------------------------------
create table growth.cro_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,
  page text not null,
  area text not null,                       -- hero, offer, images, pricing, reviews, trust, shipping, returns, atc, checkout, faq, upsell, speed, mobile
  title text not null,
  problem text,
  evidence text,
  recommendation text,
  impact int not null check (impact between 1 and 5),
  evidence_strength int not null check (evidence_strength between 1 and 5),
  effort int not null check (effort between 1 and 5),
  confidence int not null check (confidence between 1 and 5),
  risk int not null check (risk between 1 and 5),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'in_development', 'testing', 'done', 'rejected')),
  ticket text,                              -- implementation brief for the theme repo (unpublished theme first)
  source text not null default 'manual' check (source in ('manual', 'rule', 'ai')),
  experiment_id uuid references growth.experiments(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, code)
);

create table growth.tracking_checks (
  brand_id uuid not null references core.brands(id) on delete cascade,
  key text not null,                        -- meta_pixel, meta_capi, ga4_purchase, gads_conversion, utm_coverage, dedup, currency, value, consent, shopify_events
  status text not null default 'not_checked' check (status in ('not_checked', 'passed', 'warning', 'failed', 'not_applicable')),
  evidence text,
  checked_by uuid, checked_at timestamptz,
  primary key (brand_id, key)
);

create table growth.utm_links (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  base_url text not null,
  utm_source text not null, utm_medium text not null, utm_campaign text not null, utm_content text, utm_term text,
  full_url text not null,
  campaign_id uuid references growth.campaigns(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Strategy: plans, launches, research, competitors, knowledge base, content calendar
-- ---------------------------------------------------------------------------
create table growth.plans (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  kind text not null check (kind in ('annual', 'quarterly', 'monthly', 'weekly', 'launch', 'market_entry', 'seasonal', 'campaign')),
  title text not null,
  period_start date, period_end date,
  product_sku text, market char(2),
  body jsonb not null default '{}'::jsonb,  -- objective, audience, positioning, offer, channels[], creative, acquisition, conversion, retention, inventory, budget, outcomes, measurement, owners
  launch_stage text check (launch_stage in ('research', 'validation', 'positioning', 'offer', 'pricing', 'creative', 'landing_page', 'tracking', 'pre_launch', 'launch', 'optimization', 'scale')),
  readiness jsonb not null default '{}'::jsonb,
  budget_minor bigint,
  status text not null default 'draft' check (status in ('draft', 'approved', 'active', 'completed', 'cancelled')),
  outcome text,
  source text not null default 'manual' check (source in ('manual', 'template', 'ai')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table growth.plan_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  plan_id uuid not null references growth.plans(id) on delete cascade,
  title text not null,
  owner text,
  due_on date,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done', 'blocked')),
  experiment_id uuid references growth.experiments(id) on delete set null,
  task_id uuid references growth.production_tasks(id) on delete set null
);

create table growth.research_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  product_sku text, market char(2),
  kind text not null check (kind in ('persona', 'problem', 'desired_outcome', 'motivation', 'objection', 'faq', 'customer_language', 'buying_trigger', 'alternative', 'trust_requirement', 'price_sensitivity')),
  title text not null,
  detail text,
  evidence_source text,                     -- review import, support chat, survey ... (no names or contact details)
  evidence_count int not null default 0,
  status text not null default 'hypothesis' check (status in ('hypothesis', 'validated', 'rejected')),
  source text not null default 'manual' check (source in ('manual', 'import', 'ai')),
  created_by uuid,
  created_at timestamptz not null default now()
);

create table growth.competitor_refs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  competitor text not null,
  website text, ad_url text, landing_url text,
  product text, price text, offer text, messaging text, cta text, positioning text, format text,
  observed_on date not null,
  source text not null,                     -- Meta Ad Library, website, marketplace ... (public sources only)
  notes text,
  created_by uuid,
  created_at timestamptz not null default now()
);

create table growth.knowledge_docs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  title text not null,
  topic text not null,
  kind text not null check (kind in ('general_principle', 'founder_framework', 'sop', 'course_note', 'case_study', 'validated_learning')),
  body text not null,
  source_ref text,
  version int not null default 1,
  content_hash text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, content_hash)
);
create index knowledge_docs_fts on growth.knowledge_docs using gin (to_tsvector('english', title || ' ' || body));

create table growth.content_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  channel text not null check (channel in ('instagram', 'facebook', 'tiktok', 'youtube', 'blog', 'email', 'other')),
  pillar text,
  title text not null,
  caption text,
  publish_on date,
  status text not null default 'idea' check (status in ('idea', 'scripting', 'production', 'scheduled', 'published', 'cancelled')),
  creative_id uuid references growth.creatives(id) on delete set null,
  url text,
  reach bigint, engagements bigint,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Approvals: proposed external changes (never executed automatically)
-- ---------------------------------------------------------------------------
create table growth.change_proposals (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  ad_account_id uuid not null references growth.ad_accounts(id) on delete cascade,
  campaign_id uuid references growth.campaigns(id) on delete set null,
  kind text not null check (kind in ('budget_change', 'pause', 'duplicate', 'creative_replacement', 'draft_campaign', 'draft_ad_set', 'draft_ad', 'negative_keyword')),
  current_config jsonb not null default '{}'::jsonb,
  proposed_config jsonb not null default '{}'::jsonb,
  daily_exposure_change_minor bigint not null default 0,    -- account currency; positive = more spend per day
  reason text not null,
  evidence jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'executed', 'failed', 'cancelled')),
  proposed_by uuid, decided_by uuid, decided_at timestamptz, decision_note text,
  executed_at timestamptz, execution_result text,
  source text not null default 'manual' check (source in ('manual', 'rule', 'ai')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Alerts, sync runs, AI usage, Google Sheets mirror
-- ---------------------------------------------------------------------------
create table growth.alerts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  rule text not null,
  dedupe_key text not null,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  title text not null,
  entity_label text,
  href text,
  evidence jsonb not null default '{}'::jsonb,
  recommendation text,
  owner text,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved_at timestamptz, resolved_by uuid
);
create unique index growth_alerts_open_uq on growth.alerts (brand_id, dedupe_key) where status <> 'resolved';

create table growth.sync_runs (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  ad_account_id uuid references growth.ad_accounts(id) on delete cascade,
  provider text not null,
  kind text not null,                       -- verify / insights / structure / csv
  range_from date, range_to date,
  status text not null check (status in ('running', 'ok', 'partial', 'error')),
  rows_upserted int not null default 0,
  requests int not null default 0,
  message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table growth.ai_usage (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  feature text not null,
  mode text,
  model text not null,
  input_tokens int not null default 0, output_tokens int not null default 0, cache_read_tokens int not null default 0,
  cost_usd_micros bigint not null default 0,
  question_hash text,
  answer text,                              -- cached answer for identical question + data snapshot
  data_hash text,
  user_id uuid,
  created_at timestamptz not null default now()
);
create index on growth.ai_usage (brand_id, created_at desc);

create table growth.sheet_connections (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  spreadsheet_id text not null,
  title text,
  status text not null default 'pending_verification' check (status in ('pending_verification', 'verified', 'error')),
  verified_at timestamptz, last_synced_at timestamptz, last_error text
);
create table growth.sheet_outbox (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  tab text not null,
  record_id text not null,                  -- stable id: the row is updated in place, never duplicated
  row jsonb not null,
  row_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'error')),
  attempts int not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (brand_id, tab, record_id, row_hash)
);
create table growth.sheet_rows (
  brand_id uuid not null references core.brands(id) on delete cascade,
  tab text not null,
  record_id text not null,
  row_number int not null,
  row_hash text not null,
  primary key (brand_id, tab, record_id)
);

create table growth.counters (
  brand_id uuid not null references core.brands(id) on delete cascade,
  key text not null,
  next_value bigint not null default 1,
  primary key (brand_id, key)
);
create or replace function growth.next_code(p_brand uuid, p_key text, p_prefix text) returns text
language sql as $$
  insert into growth.counters (brand_id, key, next_value) values (p_brand, p_key, 2)
  on conflict (brand_id, key) do update set next_value = growth.counters.next_value + 1
  returning p_prefix || '-' || lpad((next_value - 1)::text, 4, '0')
$$;

-- ---------------------------------------------------------------------------
-- Row-level security: read for anyone with growth read access to the brand; no direct writes.
-- Costs and contribution are computed in server code and only shown to roles with the 'finance' capability.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['role_grants', 'settings', 'ad_accounts', 'campaigns', 'ad_sets', 'hooks', 'angles', 'creatives', 'creative_versions',
    'ads', 'insights_daily', 'insight_breakdowns', 'order_attribution', 'demo_orders', 'funnel_daily', 'page_speed', 'seo_daily', 'email_stats',
    'influencer_deals', 'briefs', 'production_tasks', 'production_events', 'experiments', 'experiment_variants', 'cro_items', 'tracking_checks',
    'utm_links', 'plans', 'plan_items', 'research_items', 'competitor_refs', 'knowledge_docs', 'content_items', 'change_proposals', 'alerts',
    'sync_runs', 'ai_usage', 'sheet_connections', 'sheet_outbox', 'sheet_rows', 'counters']
  loop
    execute format('alter table growth.%I enable row level security', t);
    execute format('create policy growth_read on growth.%I for select to authenticated using (growth.can(brand_id, ''read''))', t);
  end loop;
end $$;

grant select on all tables in schema growth to authenticated;
grant all on all tables in schema growth to service_role;
grant usage, select on all sequences in schema growth to service_role;
grant execute on function growth.can(uuid, text) to authenticated, service_role;
revoke execute on function growth.next_code(uuid, text, text) from authenticated, public;

create trigger t_growth_settings_touch before update on growth.settings for each row execute function core.touch_updated_at();
create trigger t_growth_tasks_touch before update on growth.production_tasks for each row execute function core.touch_updated_at();
create trigger t_growth_plans_touch before update on growth.plans for each row execute function core.touch_updated_at();

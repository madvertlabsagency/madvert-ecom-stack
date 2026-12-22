-- Madvert Research: product and market intelligence (opportunities, validation, scoring, competitors, voice of customer,
-- evidence and compliance repository, supplier discovery, development pipeline, research tasks, alerts, handoffs).
--
-- Builds on core (brands, members, audit, integration connections and encrypted secrets). Reads Profit (product costs),
-- Supply (items, supplier prices) and Growth (unit-economics defaults) without copying them, and hands work to Supply and
-- Growth through research.handoffs and their own service functions. Owns everything in schema `research`.
-- See docs/research/RESEARCH_ARCHITECTURE.md.
--
-- Access: staff read through RLS (research.can(brand, 'read')). There are no write policies for `authenticated`: every
-- write goes through server code that first checks research.can(brand, capability) with the user's own claims.
-- Fictional rows: every table that can hold sample research carries is_fictional, and a trigger refuses fictional rows
-- outside a brand flagged core.brands.is_demo, so demo research can never be mistaken for real research.

create schema if not exists research;
grant usage on schema research to authenticated, service_role;
revoke all on schema research from anon;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------
create table research.role_grants (
  brand_id uuid not null references core.brands(id) on delete cascade,
  user_id uuid not null references core.profiles(id) on delete cascade,
  role text not null check (role in ('research_manager', 'researcher', 'compliance_reviewer', 'analyst')),
  granted_by uuid,
  created_at timestamptz not null default now(),
  primary key (brand_id, user_id, role)
);

-- Capabilities: read; operate (add and edit research); approve (stage gates, shortlist, handoffs to Supply and Growth);
-- compliance (sign off evidence, claims and the compliance stage: a qualified person, never AI); configure (settings,
-- scoring weights, sources, demo); finance (see costs, margins and feasibility money).
create or replace function research.can(p_brand uuid, p_cap text) returns boolean
language sql stable security definer set search_path = research, core, pg_temp
as $$
  with r as (select core.brand_role(p_brand) as role)
  select case
    when (select role from r) is null then false
    when (select role from r) in ('owner', 'admin') then true
    when p_cap = 'read' then true
    when (select role from r) = 'operations' and p_cap = 'operate' then true
    when (select role from r) = 'finance' and p_cap = 'finance' then true
    else exists (
      select 1 from research.role_grants g
       where g.brand_id = p_brand and g.user_id = core.current_user_id()
         and case g.role
           when 'research_manager'    then p_cap in ('operate', 'approve', 'finance')
           when 'researcher'          then p_cap = 'operate'
           when 'compliance_reviewer' then p_cap = 'compliance'
           else false end)
  end
$$;

create or replace function research.fictional_guard() returns trigger language plpgsql as $$
begin
  if new.is_fictional and not exists (select 1 from core.brands where id = new.brand_id and is_demo) then
    raise exception 'fictional research rows are only allowed in a demo brand';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------
create table research.settings (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  is_demo boolean not null default false,
  currency char(3) not null default 'PKR',
  scoring_profile text not null default 'dtc_wellness',
  scoring_weights jsonb not null default '{}'::jsonb,       -- overrides of the profile weights (PRODUCT_SCORING_RULES.md)
  default_markets text[] not null default '{PK}',
  ai_enabled boolean not null default false,
  ai_monthly_budget_cents bigint check (ai_monthly_budget_cents >= 0),
  agent_provider text not null default 'none' check (agent_provider in ('none', 'anthropic_api', 'managed_agents')),
  max_task_tokens int not null default 200000 check (max_task_tokens between 1000 and 5000000),
  max_task_searches int not null default 20 check (max_task_searches between 0 and 500),
  max_task_minutes int not null default 30 check (max_task_minutes between 1 and 240),
  stale_after_days int not null default 180 check (stale_after_days between 7 and 1825),
  initialized_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table research.counters (
  brand_id uuid not null references core.brands(id) on delete cascade,
  key text not null,
  next_value bigint not null default 1,
  primary key (brand_id, key)
);
create or replace function research.next_code(p_brand uuid, p_key text, p_prefix text) returns text
language sql as $$
  insert into research.counters (brand_id, key, next_value) values (p_brand, p_key, 2)
  on conflict (brand_id, key) do update set next_value = research.counters.next_value + 1
  returning p_prefix || '-' || lpad((next_value - 1)::text, 4, '0')
$$;

-- ---------------------------------------------------------------------------
-- Product opportunities (discovery, shortlist, validation) and their scores
-- ---------------------------------------------------------------------------
create table research.opportunities (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,                         -- OP-0001
  name text not null check (length(name) between 2 and 160),
  name_key text not null,                     -- normalised name for duplicate detection
  category text,
  description text,
  origin text not null default 'manual' check (origin in ('manual', 'ai_research', 'competitor', 'customer_request', 'trend', 'complementary', 'repeat_purchase', 'bundle', 'private_label', 'international', 'improvement')),
  customer_problem text,
  target_customer text,
  target_markets text[] not null default '{}',
  product_format text,
  indicative_prices text,                     -- free text with sources, e.g. "PKR 2,500–4,000 (marketplace listings, Nov 2026)"
  expected_landed_cost_minor bigint check (expected_landed_cost_minor >= 0),
  expected_price_minor bigint check (expected_price_minor >= 0),
  repeat_potential text check (repeat_potential in ('low', 'medium', 'high')),
  regulatory_complexity text check (regulatory_complexity in ('low', 'medium', 'high')),
  shelf_life_notes text,
  shipping_complexity text check (shipping_complexity in ('low', 'medium', 'high')),
  quality_risks text,
  differentiation text,
  demand_summary text,
  competition_summary text,
  confidence text not null default 'low' check (confidence in ('low', 'medium', 'high')),
  researched_on date,
  -- links to existing catalogue (shared identifiers, no copies)
  product_sku text,
  profit_product_id uuid references profit.products(id) on delete set null,
  supply_item_id uuid references supply.items(id) on delete set null,
  -- workflow
  stage text not null default 'idea' check (stage in ('idea', 'initial_research', 'demand_validation', 'competitor_analysis', 'unit_economics', 'supplier_validation', 'samples', 'customer_testing', 'compliance_review', 'approved', 'rejected')),
  shortlisted boolean not null default false,
  ratings jsonb not null default '{}'::jsonb,   -- {component: {value 0..5, note}} entered by people (see scoring rules)
  validation jsonb not null default '{}'::jsonb,-- {question: {answer, status yes|no|partial|unknown}}
  compliance_signed_by uuid, compliance_signed_at timestamptz, compliance_note text,
  decision_note text, decided_by uuid, decided_at timestamptz,
  -- cached result of the latest score run
  score numeric(5, 1), verdict text check (verdict in ('strong', 'worth_validating', 'more_research', 'high_risk', 'rejected', 'insufficient_evidence')),
  coverage numeric(4, 3), scored_at timestamptz,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, code)
);
create unique index research_opp_name_uq on research.opportunities (brand_id, name_key);
create index on research.opportunities (brand_id, stage);

create table research.score_runs (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  opportunity_id uuid not null references research.opportunities(id) on delete cascade,
  score numeric(5, 1),
  verdict text not null,
  coverage numeric(4, 3) not null,
  profile text not null,
  weights jsonb not null,
  components jsonb not null,                  -- [{key, value, weight, points, source}]
  gates text[] not null default '{}',
  computed_by uuid,
  computed_at timestamptz not null default now()
);
create index on research.score_runs (opportunity_id, computed_at desc);

create table research.stage_events (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  opportunity_id uuid not null references research.opportunities(id) on delete cascade,
  from_stage text, to_stage text not null, note text,
  user_id uuid,
  created_at timestamptz not null default now()
);

-- Financial feasibility scenarios (deterministic, integer minor units; FEASIBILITY in PRODUCT_VALIDATION.md)
create table research.feasibility (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  opportunity_id uuid not null references research.opportunities(id) on delete cascade,
  scenario text not null check (scenario in ('conservative', 'base', 'optimistic')),
  inputs jsonb not null,
  results jsonb not null,
  assumptions text,
  sources jsonb not null default '{}'::jsonb, -- where each prefilled input came from (Profit cost, Supply quote, Growth default, manual)
  computed_at timestamptz not null default now(),
  computed_by uuid,
  unique (opportunity_id, scenario)
);

-- ---------------------------------------------------------------------------
-- Evidence and compliance repository (sources, documents, studies, CoAs, claims). Provenance on every row.
-- ---------------------------------------------------------------------------
create table research.evidence (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  opportunity_id uuid references research.opportunities(id) on delete cascade,
  competitor_id uuid,                         -- fk added below
  product_sku text,
  category text not null check (category in ('demand', 'competition', 'customer', 'cost', 'supplier', 'market', 'scientific', 'regulatory', 'quality', 'claim', 'note')),
  kind text not null check (kind in ('website', 'screenshot', 'photo', 'video', 'advertisement', 'document', 'note', 'study', 'regulation', 'certificate_of_analysis', 'lab_report', 'safety_document', 'label_requirement', 'claim_substantiation', 'dataset', 'survey')),
  title text not null check (length(title) between 2 and 300),
  url text,
  storage_path text,                          -- private storage object (never a public bucket)
  excerpt text,                               -- quoted text exactly as found; never paraphrased into a quote
  source_name text,
  observed_on date,
  published_on date,
  reliability text not null default 'unverified' check (reliability in ('verified_fact', 'third_party_estimate', 'hypothesis', 'unverified')),
  -- scientific fields
  study_type text, population text, ingredient text, limitations text, relevance text,
  evidence_level text check (evidence_level in ('ingredient', 'finished_product', 'not_applicable')),
  market char(2),
  -- review by a qualified person (compliance capability) for scientific, regulatory, quality and claim evidence
  review_status text not null default 'not_required' check (review_status in ('not_required', 'pending', 'approved', 'rejected')),
  reviewed_by uuid, reviewed_at timestamptz, review_note text,
  version int not null default 1,
  supersedes uuid references research.evidence(id) on delete set null,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index on research.evidence (brand_id, opportunity_id);
create unique index research_evidence_url_uq on research.evidence (brand_id, coalesce(opportunity_id, '00000000-0000-0000-0000-000000000000'::uuid), url, version) where url is not null;

-- ---------------------------------------------------------------------------
-- Competitor intelligence
-- ---------------------------------------------------------------------------
create table research.competitors (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  name text not null check (length(name) between 1 and 160),
  domain text,                                -- normalised host for duplicate detection
  website text,
  country char(2),
  markets text[] not null default '{}',
  categories text[] not null default '{}',
  kind text not null default 'direct' check (kind in ('direct', 'indirect', 'aspirational', 'substitute')),
  positioning text,
  audience_hypothesis text,                   -- always a hypothesis
  price_range text,
  shipping_terms text,
  return_policy text,
  social_links jsonb not null default '{}'::jsonb,
  trust_signals text,
  claims text,
  strengths text, weaknesses text, differentiation text,
  third_party_estimates text,                 -- always labelled estimate, with source
  watchlist boolean not null default false,
  last_researched_on date,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index research_competitor_name_uq on research.competitors (brand_id, lower(name));
create unique index research_competitor_domain_uq on research.competitors (brand_id, domain) where domain is not null;
alter table research.evidence add constraint evidence_competitor_fk foreign key (competitor_id) references research.competitors(id) on delete cascade;

create table research.competitor_products (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  competitor_id uuid not null references research.competitors(id) on delete cascade,
  name text not null,
  category text, format text, size text,
  url text,
  currency char(3) not null default 'PKR',
  price_minor bigint check (price_minor >= 0),           -- last observed list price
  sale_price_minor bigint check (sale_price_minor >= 0), -- last observed price after a visible discount
  offer text,
  claims text,
  available boolean,
  first_seen date not null,
  last_seen date not null,
  is_fictional boolean not null default false,
  unique (competitor_id, name)
);

-- Everything observed about a competitor over time: price points, launches, offers, messaging, availability.
-- Append-only; the pricing monitor and change history read from here.
create table research.observations (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  competitor_id uuid not null references research.competitors(id) on delete cascade,
  product_id uuid references research.competitor_products(id) on delete cascade,
  kind text not null check (kind in ('price', 'discount', 'offer', 'launch', 'variant', 'availability', 'messaging', 'homepage', 'shipping', 'ad', 'content', 'review_trend')),
  field text,
  old_value text,
  new_value text,
  price_minor bigint, sale_price_minor bigint, currency char(3),
  source_url text,
  source text not null default 'manual' check (source in ('manual', 'import', 'collector', 'agent')),
  observed_at timestamptz not null default now(),
  summary text,
  is_fictional boolean not null default false,
  created_by uuid
);
create index on research.observations (brand_id, observed_at desc);
create index on research.observations (competitor_id, observed_at desc);

-- Watchlist page snapshots for the conventional collector (hash and permitted metadata only, no full copies).
create table research.page_snapshots (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  competitor_id uuid not null references research.competitors(id) on delete cascade,
  url text not null,
  status text not null check (status in ('ok', 'blocked_by_robots', 'http_error', 'not_html', 'skipped')),
  http_status int,
  content_hash text,
  title text,
  meta_description text,
  prices text[],
  fetched_at timestamptz not null default now()
);
create index on research.page_snapshots (competitor_id, url, fetched_at desc);

-- Advertisement research library (public ads only; no ROAS or spend claims)
create table research.ad_records (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,
  competitor_id uuid references research.competitors(id) on delete set null,
  advertiser text not null,
  product text,
  platform text not null check (platform in ('meta', 'tiktok', 'youtube', 'google', 'snapchat', 'other')),
  format text check (format in ('static', 'video', 'ugc_video', 'carousel', 'story', 'reel', 'search', 'other')),
  hook text, angle text, offer text, cta text,
  ad_url text, landing_url text, storage_path text,
  first_seen date, last_seen date,
  public_status text check (public_status in ('active', 'inactive', 'unknown')),
  notes text,
  patterns text[] not null default '{}',     -- deterministic tags (offer type, hook type)
  sent_to_growth_at timestamptz,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, code)
);
create unique index research_ad_url_uq on research.ad_records (brand_id, ad_url) where ad_url is not null;

-- ---------------------------------------------------------------------------
-- Voice of customer: observations (reviews, support, surveys, public comments). Text is masked for personal data.
-- ---------------------------------------------------------------------------
create table research.review_observations (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  scope text not null check (scope in ('internal', 'competitor', 'market')),   -- internal feedback is kept apart
  source_kind text not null check (source_kind in ('shopify_review', 'support', 'product_feedback', 'survey', 'competitor_review', 'marketplace_review', 'reddit', 'public_comment', 'other')),
  source_name text,
  source_url text,
  competitor_id uuid references research.competitors(id) on delete set null,
  product_sku text,
  product_label text,
  rating smallint check (rating between 1 and 5),
  text text not null check (length(text) between 2 and 4000),
  text_hash text not null,
  language text not null default 'en' check (language in ('en', 'ur', 'roman_ur', 'ar', 'other')),
  themes text[] not null default '{}',
  sentiment text check (sentiment in ('positive', 'neutral', 'negative')),
  observed_on date,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, source_kind, text_hash)
);
create index on research.review_observations (brand_id, scope, observed_on desc);

-- Customer avatars and positioning (hypotheses until validated with evidence)
create table research.avatars (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  opportunity_id uuid references research.opportunities(id) on delete set null,
  product_sku text,
  market char(2) not null default 'PK',
  name text not null,
  segment text,
  demographics text,                          -- segment-level only; never about an individual customer
  problems text, desired_outcomes text, motivations text, objections text, alternatives text, trust_requirements text, customer_language text,
  awareness_stage text check (awareness_stage in ('unaware', 'problem_aware', 'solution_aware', 'product_aware', 'most_aware')),
  price_sensitivity text check (price_sensitivity in ('low', 'medium', 'high')),
  positioning text,
  value_proposition text,
  evidence_note text,
  status text not null default 'hypothesis' check (status in ('hypothesis', 'validated', 'rejected')),
  sent_to_growth_at timestamptz,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Markets and country intelligence
-- ---------------------------------------------------------------------------
create table research.markets (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  country char(2) not null,
  name text not null,
  currency char(3),
  payment_methods text, cod_suitability text, delivery_expectations text, channels text, advertising_notes text,
  localization text, import_requirements text, regulatory_notes text, risks text, customer_preferences text,
  sources text,
  last_reviewed_on date,
  is_fictional boolean not null default false,
  unique (brand_id, country)
);

-- Market comparison scorecard per opportunity (criteria rated 0..5 by people with notes; deterministic total)
create table research.market_assessments (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  opportunity_id uuid references research.opportunities(id) on delete cascade,
  market_id uuid not null references research.markets(id) on delete cascade,
  ratings jsonb not null default '{}'::jsonb,
  score numeric(5, 1),
  scenario text,
  notes text,
  is_fictional boolean not null default false,
  created_by uuid,
  updated_at timestamptz not null default now(),
  unique (opportunity_id, market_id)
);

-- ---------------------------------------------------------------------------
-- Supplier discovery (research only: Madvert Supply owns real suppliers; approved candidates are transferred there)
-- ---------------------------------------------------------------------------
create table research.supplier_candidates (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  opportunity_id uuid references research.opportunities(id) on delete set null,
  name text not null,
  kind text not null check (kind in ('raw_material', 'packaging', 'supplement_manufacturer', 'private_label', 'contract_manufacturer', 'laboratory', 'warehouse', 'distributor', 'sourcing_partner')),
  country char(2),
  city text,
  website text,
  capabilities text,
  moq_note text,
  lead_time_note text,                        -- only when sourced; with source
  certifications_claimed text,                -- as claimed by the supplier; not verified until documents are reviewed
  source_urls text[] not null default '{}',
  status text not null default 'discovered' check (status in ('discovered', 'under_research', 'contacted', 'quotation_requested', 'sample_requested', 'verified', 'approved', 'rejected')),
  verification_note text,
  supply_supplier_id uuid references supply.suppliers(id) on delete set null,
  transferred_at timestamptz,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index research_supplier_name_uq on research.supplier_candidates (brand_id, lower(name));

-- ---------------------------------------------------------------------------
-- Product development pipeline and improvement requests
-- ---------------------------------------------------------------------------
create table research.dev_projects (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,
  opportunity_id uuid references research.opportunities(id) on delete set null,
  title text not null,
  stage text not null default 'backlog' check (stage in ('backlog', 'research', 'validation', 'sourcing', 'samples', 'testing', 'finalization', 'approved', 'pre_launch', 'launched', 'cancelled')),
  owner text,
  due_on date,
  started_on date,
  spec jsonb not null default '{}'::jsonb,    -- product + packaging specification, versioned by spec_version
  spec_version int not null default 1,
  checklist jsonb not null default '{}'::jsonb,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, code)
);
create table research.dev_events (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  project_id uuid not null references research.dev_projects(id) on delete cascade,
  from_stage text, to_stage text, note text,
  user_id uuid,
  created_at timestamptz not null default now()
);

create table research.improvements (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,
  product_sku text,
  title text not null,
  hypothesis text not null,                   -- an observation to investigate, never a confirmed defect
  theme text,
  evidence_count int not null default 0,
  evidence_ids uuid[] not null default '{}',
  target text not null default 'supply' check (target in ('supply', 'growth', 'research')),
  request_kind text check (request_kind in ('supplier_investigation', 'packaging_investigation', 'formulation_review', 'messaging_review', 'other')),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'sent', 'in_investigation', 'confirmed', 'not_confirmed', 'closed')),
  decided_by uuid, decided_at timestamptz,
  is_fictional boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, code)
);

-- ---------------------------------------------------------------------------
-- Cross-department handoffs (research.handoffs.v1): an outbox the receiving department reads and answers.
-- ---------------------------------------------------------------------------
create table research.handoffs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  target text not null check (target in ('supply', 'growth', 'profit')),
  kind text not null check (kind in ('supplier_candidate', 'packaging_investigation', 'supplier_investigation', 'creative_insight', 'customer_insight', 'positioning', 'launch_package', 'validation_campaign', 'feasibility_review')),
  title text not null,
  payload jsonb not null default '{}'::jsonb,
  source_type text not null, source_id uuid not null,
  status text not null default 'sent' check (status in ('sent', 'accepted', 'declined', 'done')),
  target_ref text,                            -- id created in the receiving department, when it created something
  created_by uuid, created_at timestamptz not null default now(),
  answered_by uuid, answered_at timestamptz, answer_note text,
  unique (brand_id, kind, source_id)
);

-- ---------------------------------------------------------------------------
-- Research sources (connection status per brand) and research tasks (optional agents with hard budgets)
-- ---------------------------------------------------------------------------
create table research.source_status (
  brand_id uuid not null references core.brands(id) on delete cascade,
  source_key text not null,                   -- key in src/modules/research/sources.ts
  status text not null check (status in ('manual_only', 'awaiting_credentials', 'pending_verification', 'connected', 'error', 'disabled')),
  connection_id uuid references core.integration_connections(id) on delete set null,
  verified_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (brand_id, source_key)
);

create table research.tasks (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  code text not null,
  agent text not null check (agent in ('product_discovery', 'competitor', 'market', 'review_mining', 'supplier_discovery', 'advertisement')),
  objective text not null,
  scope text,
  market char(2),
  allowed_sources text[] not null default '{}',
  deliverables text,
  completion_criteria text,
  verification text,
  opportunity_id uuid references research.opportunities(id) on delete set null,
  competitor_id uuid references research.competitors(id) on delete set null,
  provider text not null default 'none' check (provider in ('none', 'anthropic_api', 'managed_agents')),
  max_minutes int not null check (max_minutes between 1 and 240),
  token_budget int not null check (token_budget between 1000 and 5000000),
  search_budget int not null check (search_budget between 0 and 500),
  status text not null default 'queued' check (status in ('draft', 'queued', 'running', 'completed', 'failed', 'cancelled', 'budget_exhausted', 'timed_out')),
  cancel_requested boolean not null default false,
  progress text,
  steps int not null default 0,
  tokens_used int not null default 0,
  searches_used int not null default 0,
  cost_usd_micros bigint not null default 0,
  result jsonb,                               -- {facts[], estimates[], hypotheses[], recommendations[], sources[]}
  state jsonb,                                -- conversation so far, so a run can resume in the next worker invocation
  locked_until timestamptz,                   -- worker lease (one worker per task)
  error text,
  started_at timestamptz, finished_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (brand_id, code)
);
create index on research.tasks (status, created_at);

create table research.ai_usage (
  id bigint generated always as identity primary key,
  brand_id uuid not null references core.brands(id) on delete cascade,
  feature text not null,
  task_id uuid references research.tasks(id) on delete set null,
  model text not null,
  input_tokens int not null default 0, output_tokens int not null default 0,
  searches int not null default 0,
  cost_usd_micros bigint not null default 0,
  user_id uuid,
  created_at timestamptz not null default now()
);
create index on research.ai_usage (brand_id, created_at desc);

-- Schedules: which conventional jobs run, how often (the cron route reads these)
create table research.schedules (
  brand_id uuid not null references core.brands(id) on delete cascade,
  job text not null check (job in ('alerts', 'watchlist_snapshots', 'competitor_digest', 'stale_research', 'portfolio_review')),
  cadence text not null check (cadence in ('off', 'daily', 'weekly', 'monthly')),
  last_run_at timestamptz,
  last_result text,
  primary key (brand_id, job)
);

-- ---------------------------------------------------------------------------
-- Alerts (deduplicated while open)
-- ---------------------------------------------------------------------------
create table research.alerts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  rule text not null,
  dedupe_key text not null,
  severity text not null check (severity in ('info', 'warning', 'critical')),
  title text not null,
  href text,
  evidence jsonb not null default '{}'::jsonb,
  recommendation text,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'resolved')),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved_at timestamptz, resolved_by uuid
);
create unique index research_alerts_open_uq on research.alerts (brand_id, dedupe_key) where status <> 'resolved';

-- ---------------------------------------------------------------------------
-- Guards, RLS, grants
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['opportunities', 'evidence', 'competitors', 'competitor_products', 'observations', 'ad_records', 'review_observations',
    'avatars', 'markets', 'market_assessments', 'supplier_candidates', 'dev_projects', 'improvements']
  loop
    execute format('create trigger t_fictional_guard before insert or update on research.%I for each row execute function research.fictional_guard()', t);
  end loop;
  foreach t in array array['role_grants', 'settings', 'counters', 'opportunities', 'score_runs', 'stage_events', 'feasibility', 'evidence', 'competitors',
    'competitor_products', 'observations', 'page_snapshots', 'ad_records', 'review_observations', 'avatars', 'markets', 'market_assessments',
    'supplier_candidates', 'dev_projects', 'dev_events', 'improvements', 'handoffs', 'source_status', 'tasks', 'ai_usage', 'schedules', 'alerts']
  loop
    execute format('alter table research.%I enable row level security', t);
    execute format('create policy research_read on research.%I for select to authenticated using (research.can(brand_id, ''read''))', t);
  end loop;
end $$;

grant select on all tables in schema research to authenticated;
grant all on all tables in schema research to service_role;
grant usage, select on all sequences in schema research to service_role;
grant execute on function research.can(uuid, text) to authenticated, service_role;
revoke execute on function research.next_code(uuid, text, text) from authenticated, public;

create trigger t_research_settings_touch before update on research.settings for each row execute function core.touch_updated_at();
create trigger t_research_opp_touch before update on research.opportunities for each row execute function core.touch_updated_at();
create trigger t_research_dev_touch before update on research.dev_projects for each row execute function core.touch_updated_at();

-- Madvert Lens: creative analytics for our own ads and a research library of competitors' public ads.
--
-- Own ad results stay in growth.insights_daily (Growth owns them; Lens reads). Lens owns competitor brands and ads,
-- boards, saved views, and the picture/text details of our own ads. Access uses growth.can(): the people who work on
-- ads are the same. Staff read through RLS; there are no write policies, so writes go through server code only.
-- Competitor spend, sales and ROAS are not public and have no column here on purpose.

create schema if not exists lens;
grant usage on schema lens to authenticated, service_role;
revoke all on schema lens from anon;

-- Real 3-second views and ThruPlays for hook and hold rates (additive; Growth fills them from Meta).
alter table growth.insights_daily add column if not exists video_3s bigint;
alter table growth.insights_daily add column if not exists thruplays bigint;

create table lens.settings (
  brand_id uuid primary key references core.brands(id) on delete cascade,
  winner_days int not null default 30 check (winner_days between 7 and 365),     -- a competitor ad that ran this long counts as a likely winner
  min_impressions int not null default 1000 check (min_impressions >= 0),        -- own ads below this get no score
  updated_at timestamptz not null default now()
);

create table lens.competitors (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  page_id text,                              -- Facebook page id; empty until the first collection finds it
  name text not null check (length(name) between 1 and 160),
  domain text, logo_url text, followers int,
  status text not null default 'requested' check (status in ('requested', 'tracking', 'paused')),
  source text, last_synced_at timestamptz,
  data_through date,                         -- the last day the source had looked at; often earlier than the day we collected
  created_by uuid, created_at timestamptz not null default now(),
  unique (brand_id, page_id)
);

create table lens.competitor_ads (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  competitor_id uuid not null references lens.competitors(id) on delete cascade,
  external_id text not null,                 -- Meta Ad Library id
  format text not null check (format in ('image', 'video', 'carousel', 'other')),
  status text not null check (status in ('active', 'inactive')),
  launched_on date not null, paused_on date, last_seen_on date not null,
  rank int check (rank > 0),                 -- position by impressions among the brand's ads, as the source reports it
  headline text, excerpt text check (length(excerpt) <= 280),   -- start of the ad text only; the full ad is one link away
  cta text, landing_url text, media_url text, thumb_url text, partner text,
  concept text not null,                     -- ads sharing the same message (rules.ts conceptKey)
  hook text not null, angle text not null, offer text not null, language text not null, product text,
  labels text[] not null default '{}',       -- added by people
  first_collected_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (competitor_id, external_id)
);
create index on lens.competitor_ads (brand_id, launched_on desc);
create index on lens.competitor_ads (competitor_id, status);
create index on lens.competitor_ads (competitor_id, concept);

create table lens.sightings (
  brand_id uuid not null references core.brands(id) on delete cascade,
  ad_id uuid not null references lens.competitor_ads(id) on delete cascade,
  day date not null, rank int,
  primary key (ad_id, day)
);

create table lens.own_ads (
  ad_id uuid primary key references growth.ads(id) on delete cascade,
  brand_id uuid not null references core.brands(id) on delete cascade,
  creative_external_id text, format text not null default 'other' check (format in ('image', 'video', 'carousel', 'other')),
  headline text, body text, landing_url text, thumb_url text, launched_on date, delivery text,
  hook text not null, angle text not null, offer text not null, language text not null,
  updated_at timestamptz not null default now()
);
create index on lens.own_ads (brand_id);

create table lens.boards (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  name text not null check (length(name) between 1 and 120), description text,
  created_by uuid, created_at timestamptz not null default now(),
  unique (brand_id, name)
);
create table lens.board_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  board_id uuid not null references lens.boards(id) on delete cascade,
  ad_id uuid not null references lens.competitor_ads(id) on delete cascade,
  note text check (length(note) <= 500),
  created_by uuid, created_at timestamptz not null default now(),
  unique (board_id, ad_id)
);
create table lens.saved_views (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  path text not null check (path ~ '^/lens(/|\?|$)' and length(path) <= 600),
  created_by uuid, created_at timestamptz not null default now(),
  unique (brand_id, name)
);

-- Keys for the collector. A key can only add ad data to its own brand; only its hash is stored.
create table lens.ingest_keys (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  label text not null, key_hash text not null unique,
  last_used_at timestamptz, revoked_at timestamptz,
  created_by uuid, created_at timestamptz not null default now()
);
create table lens.runs (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  source text not null, kind text not null, subject text,
  status text not null check (status in ('ok', 'error')), rows int not null default 0, message text,
  created_at timestamptz not null default now()
);
create index on lens.runs (brand_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['settings', 'competitors', 'competitor_ads', 'sightings', 'own_ads', 'boards', 'board_items', 'saved_views', 'runs'] loop
    execute format('alter table lens.%I enable row level security', t);
    execute format('create policy lens_read on lens.%I for select to authenticated using (growth.can(brand_id, ''read''))', t);
    execute format('grant select on lens.%I to authenticated', t);
  end loop;
end $$;
alter table lens.ingest_keys enable row level security;   -- no policy and no grant: server code only
grant all on all tables in schema lens to service_role;

-- Madvert Analytics (the lens schema, second round): project-only access with invites, a brand directory to follow from,
-- full ad text and timed transcripts as a private reference, video length, creators with outreach, and team tags.
--
-- lens.members is unknown to core.brand_role() on purpose: a client or editor added here can open this app only.
-- Every other department still answers "no access" for them.

create table lens.members (
  brand_id uuid not null references core.brands(id) on delete cascade,
  user_id uuid not null references core.profiles(id) on delete cascade,
  level text not null check (level in ('client', 'creator', 'manager')),   -- view / add and edit / also connect and set targets
  see_money boolean not null default false,
  created_by uuid, created_at timestamptz not null default now(),
  primary key (brand_id, user_id)
);
create index on lens.members (user_id);

-- 'admin' (team and projects) is answered by growth.can() only, so it always needs a core owner or admin.
create or replace function lens.can(p_brand uuid, p_cap text) returns boolean
language sql stable security definer set search_path = lens, growth, core, pg_temp
as $$
  select growth.can(p_brand, p_cap) or exists (
    select 1 from lens.members m where m.brand_id = p_brand and m.user_id = core.current_user_id()
       and case p_cap when 'read' then true when 'operate' then m.level in ('creator', 'manager') when 'approve' then m.level = 'manager'
             when 'configure' then m.level = 'manager' when 'finance' then m.see_money else false end)
$$;
-- The projects shared with the signed-in person through lens.members. Names only; core.brands stays closed to them.
create or replace function lens.my_projects() returns table (id uuid, name text, slug text, organization_id uuid, organization_name text, level text, currency text, timezone text)
language sql stable security definer set search_path = lens, core, pg_temp
as $$
  select b.id, b.name, b.slug, b.organization_id, o.name, m.level, b.currency::text, b.timezone
    from lens.members m join core.brands b on b.id = m.brand_id join core.organizations o on o.id = b.organization_id
   where m.user_id = core.current_user_id()
$$;
revoke all on function lens.can(uuid, text), lens.my_projects() from public, anon;
grant execute on function lens.can(uuid, text), lens.my_projects() to authenticated, service_role;

create table lens.invites (
  id uuid primary key default gen_random_uuid(),
  brand_ids uuid[] not null check (cardinality(brand_ids) between 1 and 50),
  email text not null, full_name text,
  level text not null check (level in ('client', 'creator', 'manager')), see_money boolean not null default false,
  token_hash text not null unique,
  expires_at timestamptz not null, accepted_at timestamptz, accepted_by uuid, revoked_at timestamptz,
  created_by uuid not null, created_at timestamptz not null default now()
);

-- Brands a project can follow. Public page facts only, shared by all projects.
create table lens.directory (
  id uuid primary key default gen_random_uuid(),
  motion_id text unique, page_id text unique,
  name text not null, domain text, logo_url text, industry text, country text,
  followers int, active_ads int, total_ads int,
  source text not null, checked_on date not null
);

alter table lens.competitors add column kind text not null default 'competitor' check (kind in ('competitor', 'inspiration'));
alter table lens.competitors add column industry text;
alter table lens.competitors add column motion_id text;

-- Full text and transcript: a private, labelled reference for the team. Nothing copies them into a brief's script.
alter table lens.competitor_ads add column body text check (length(body) <= 8000);
alter table lens.competitor_ads add column source_ref text;                       -- id at the source, used to ask for a transcript
alter table lens.competitor_ads add column duration_s numeric(7,1) check (duration_s >= 0);
alter table lens.competitor_ads add column transcript jsonb;                      -- [{s: seconds, e: seconds, t: text}]
alter table lens.competitor_ads add column transcript_state text not null default 'none' check (transcript_state in ('none', 'requested', 'ready', 'no_speech'));
alter table lens.competitor_ads add column transcript_requested_at timestamptz;
alter table lens.competitor_ads add column creator text;                          -- the page that ran it together with the brand
create index on lens.competitor_ads (brand_id, transcript_state) where transcript_state = 'requested';

alter table lens.own_ads add column duration_s numeric(7,1) check (duration_s >= 0);
alter table lens.own_ads add column persona text;
alter table lens.own_ads add column visual text;
alter table lens.own_ads add column theme text;

alter table lens.boards add column template text;

-- Creators: brand_id null = public directory with its source; otherwise added by that project's team.
create table lens.creators (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid references core.brands(id) on delete cascade,
  handle text not null check (handle ~ '^[a-z0-9._]{1,40}$'),
  name text, city text, country text, niches text[] not null default '{}',
  followers int check (followers >= 0), engagement numeric(6,2) check (engagement >= 0), reel_plays int check (reel_plays >= 0),
  source text not null, source_url text, checked_on date not null,
  unique nulls not distinct (brand_id, handle)
);
create table lens.outreach (
  brand_id uuid not null references core.brands(id) on delete cascade,
  creator_key text not null check (length(creator_key) <= 80),
  name text not null,
  status text not null default 'shortlist' check (status in ('shortlist', 'contacted', 'talking', 'agreed', 'live', 'done', 'declined')),
  quoted_minor bigint check (quoted_minor >= 0), deliverables text, note text,
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (brand_id, creator_key)
);

do $$
declare t text;
begin
  foreach t in array array['settings', 'competitors', 'competitor_ads', 'sightings', 'own_ads', 'boards', 'board_items', 'saved_views', 'runs'] loop
    execute format('drop policy lens_read on lens.%I', t);
    execute format('create policy lens_read on lens.%I for select to authenticated using (lens.can(brand_id, ''read''))', t);
  end loop;
  foreach t in array array['members', 'invites', 'directory', 'creators', 'outreach'] loop
    execute format('alter table lens.%I enable row level security', t);
  end loop;
end $$;
create policy lens_read on lens.outreach for select to authenticated using (lens.can(brand_id, 'read'));
create policy lens_read on lens.creators for select to authenticated using (brand_id is null or lens.can(brand_id, 'read'));
create policy lens_read on lens.directory for select to authenticated using (true);
create policy lens_read on lens.members for select to authenticated using (user_id = core.current_user_id() or lens.can(brand_id, 'admin'));
grant select on lens.outreach, lens.creators, lens.directory, lens.members to authenticated;
-- lens.invites has no policy and no grant: server code only.
grant all on all tables in schema lens to service_role;

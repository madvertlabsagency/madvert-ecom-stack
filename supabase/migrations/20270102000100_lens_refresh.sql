-- "Get new ads": a person starts one collection from the connected ad source. Nothing runs by itself.
create table lens.refreshes (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references core.brands(id) on delete cascade,
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  todo uuid[] not null default '{}',                 -- brands still to collect
  total int not null default 0, ads int not null default 0, transcripts int not null default 0, credits int not null default 0,
  notes text[] not null default '{}',                -- what could not be collected, in plain words
  beat_at timestamptz not null default now(),        -- last sign of life; a silent run may be replaced
  requested_by uuid, created_at timestamptz not null default now(), finished_at timestamptz
);
create index on lens.refreshes (brand_id, created_at desc);
alter table lens.refreshes enable row level security;
create policy lens_read on lens.refreshes for select to authenticated using (lens.can(brand_id, 'read'));
grant select on lens.refreshes to authenticated;
grant all on lens.refreshes to service_role;
-- Pictures and videos we keep ourselves. A later collection never replaces a kept copy with a link that expires.
alter table lens.competitor_ads add column media_kept boolean not null default false, add column media_tries int not null default 0;
alter table lens.competitor_ads drop constraint competitor_ads_transcript_state_check;
alter table lens.competitor_ads add constraint competitor_ads_transcript_state_check check (transcript_state in ('none', 'requested', 'ready', 'no_speech', 'unavailable'));

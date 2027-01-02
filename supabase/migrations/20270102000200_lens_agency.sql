-- Agency view: the agency adds a client company with its own login. 'owner' is the client's own head: full use of this app for
-- that company and its people, and still no role in any other app and nothing of any other company.
alter table lens.members drop constraint members_level_check, add constraint members_level_check check (level in ('client', 'creator', 'manager', 'owner'));
alter table lens.invites drop constraint invites_level_check, add constraint invites_level_check check (level in ('client', 'creator', 'manager', 'owner'));

-- 'admin' (agency: companies, credits, keys) needs a core owner or admin. 'people' is the team of one company.
create or replace function lens.can(p_brand uuid, p_cap text) returns boolean
language sql stable security definer set search_path = lens, growth, core, pg_temp
as $$
  select growth.can(p_brand, case when p_cap = 'people' then 'admin' else p_cap end) or exists (
    select 1 from lens.members m where m.brand_id = p_brand and m.user_id = core.current_user_id()
       and case p_cap when 'read' then true when 'operate' then m.level in ('creator', 'manager', 'owner') when 'approve' then m.level in ('manager', 'owner')
             when 'configure' then m.level in ('manager', 'owner') when 'people' then m.level = 'owner' when 'finance' then m.see_money else false end)
$$;
drop policy lens_read on lens.members;
create policy lens_read on lens.members for select to authenticated using (user_id = core.current_user_id() or lens.can(brand_id, 'people'));

alter table lens.settings
  add column setup_done_at timestamptz,                                                       -- null: the first-time setup is still offered
  add column industry text check (length(industry) <= 80),
  add column monthly_credits int check (monthly_credits >= 0),                                -- ad service credits this company may use in a month; null = no limit
  add column credits_per_brand int not null default 10 check (credits_per_brand between 1 and 40);  -- most credits for one competitor in one collection
insert into lens.settings (brand_id, setup_done_at) select b.id, now() from core.brands b where exists (select 1 from lens.competitors c where c.brand_id = b.id)
  on conflict (brand_id) do update set setup_done_at = excluded.setup_done_at;

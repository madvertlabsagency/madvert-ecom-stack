-- Supabase-only resources. Guarded so the same migrations run on plain Postgres in CI.

-- Private bucket for COD settlement evidence and brand assets (served through signed URLs only).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('settlement-evidence', 'settlement-evidence', false)
      on conflict (id) do nothing;
    insert into storage.buckets (id, name, public) values ('brand-assets', 'brand-assets', false)
      on conflict (id) do nothing;
    -- Objects live under "<brand_id>/...". Finance/admin staff of that brand may upload and read; nobody may update/delete.
    execute $p$create policy "evidence read" on storage.objects for select to authenticated
      using (bucket_id = 'settlement-evidence' and core.can_brand(((storage.foldername(name))[1])::uuid, 'finance'))$p$;
    execute $p$create policy "evidence upload" on storage.objects for insert to authenticated
      with check (bucket_id = 'settlement-evidence' and core.can_brand(((storage.foldername(name))[1])::uuid, 'finance'))$p$;
    execute $p$create policy "brand assets read" on storage.objects for select to authenticated
      using (bucket_id = 'brand-assets' and core.can_read_brand(((storage.foldername(name))[1])::uuid))$p$;
    execute $p$create policy "brand assets write" on storage.objects for insert to authenticated
      with check (bucket_id = 'brand-assets' and core.can_brand(((storage.foldername(name))[1])::uuid, 'manage'))$p$;
  end if;
end $$;

-- Retention: clear contact details that are only needed for messaging, 120 days after an order's last shipment
-- reached a terminal status. Verification hashes stay so customers can still look the order up.
create or replace function track.apply_retention(p_days int default 120) returns int
language plpgsql
as $$
declare n int;
begin
  update track.orders o
     set contact_email = null, contact_phone = null
   where (o.contact_email is not null or o.contact_phone is not null)
     and o.placed_at < now() - make_interval(days => p_days)
     and not exists (
       select 1 from track.shipments s join track.shipment_statuses st on st.code = s.current_status
        where s.order_id = o.id and not st.is_terminal);
  get diagnostics n = row_count;
  delete from core.rate_limits where window_start < now() - interval '1 day';
  return n;
end $$;
revoke execute on function track.apply_retention(int) from public;
grant execute on function track.apply_retention(int) to service_role;

-- Frequent scheduling via Supabase Cron (pg_cron + pg_net). Vercel Hobby allows only daily crons, so vercel.json
-- keeps a once-a-day safety net and these jobs do the real work. Run once in the Supabase SQL editor after:
--   1. Database → Extensions: enable pg_cron and pg_net.
--   2. Vault: add secrets 'mt_app_url' (e.g. https://your-admin.vercel.app) and 'mt_cron_secret' (= CRON_SECRET).
-- No secret is stored in this file.
select cron.schedule('mt-jobs-run', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'mt_app_url') || '/api/jobs/run',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mt_cron_secret')),
    timeout_milliseconds := 55000)
$$);
select cron.schedule('mt-sweep', '*/15 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'mt_app_url') || '/api/cron/sweep',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mt_cron_secret')),
    timeout_milliseconds := 55000)
$$);
select cron.schedule('profit-sheets', '*/5 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'mt_app_url') || '/api/cron/profit-sheets',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mt_cron_secret')),
    timeout_milliseconds := 55000)
$$);
-- Madvert Growth: refresh Meta insights (last 3 days), alerts and the marketing Sheets mirror every 30 minutes.
select cron.schedule('growth-sync', '*/30 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'mt_app_url') || '/api/cron/growth',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'mt_cron_secret')),
    timeout_milliseconds := 55000)
$$);
-- To stop: select cron.unschedule('mt-jobs-run'); select cron.unschedule('mt-sweep'); select cron.unschedule('profit-sheets'); select cron.unschedule('growth-sync');

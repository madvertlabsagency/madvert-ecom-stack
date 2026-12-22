# Deployment

## 1. Supabase
1. Create a project (region close to Pakistan, e.g. Mumbai `ap-south-1`).
2. Apply migrations: `supabase link` then `supabase db push` (or run the files in `supabase/migrations/` in order in
   the SQL editor).
3. Auth → enable Email (magic link or password) for staff. Disable public sign-ups if you prefer invites; access is
   granted only through organization/brand membership anyway.
4. Do **not** add `core` or `track` to the Data API exposed schemas.
5. Settings → Database → copy the **transaction pooler** connection string (port 6543) for `DATABASE_URL`.

## 2. Vercel
1. Import `madvertlabsagency/madvert-ecom-stack`. Framework: Next.js.
2. Environment variables (Production + Preview), from `.env.example`:
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `DATABASE_URL`, `MT_ENCRYPTION_KEY`
   (`openssl rand -base64 32`, back it up: losing it makes stored secrets and links unreadable), `MT_APP_URL`,
   `MT_ADMIN_HOSTS` (the admin hostname), `MT_BOOTSTRAP_ADMIN_EMAILS`, `CRON_SECRET` (≥24 chars),
   `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`; later `RESEND_API_KEY`, `WHATSAPP_ACCESS_TOKEN`,
   `WHATSAPP_PHONE_NUMBER_ID`. Never set `SHOPIFY_API_BASE_OVERRIDE` in production.
3. Deploy. `vercel.json` only registers **daily** safety-net crons, because Vercel Hobby rejects any cron that runs
   more than once a day (the deployment fails). The real schedule (jobs every minute, sweep every 15 minutes) runs
   from Supabase Cron: run `scripts/supabase-cron.sql` once (instructions inside; secrets come from Supabase Vault).
   On Vercel Pro you may instead set the vercel.json schedules to `* * * * *` and `*/15 * * * *`.
   Webhooks also start a worker right after responding, so new orders don't wait for the cron.
4. Optional custom admin domain (e.g. `track-admin.madvertlabs.com`); put it in `MT_ADMIN_HOSTS`.
5. Check `GET /api/health` returns `{ "ok": true }`.

## 3. First run
Sign in with a bootstrap email → Brands: create organization, then brand "Earthly Elementals" (PKR, Asia/Karachi)
→ fill tracking page URL and support contacts → follow the Setup wizard (13 steps).

## 4. Shopify + theme
Follow docs/SHOPIFY_SETUP.md. Theme changes go to an **unpublished** theme first; publish only after sign-off.

## ERP deployment (Profit, Supply, Growth, Engage, Research, Track admin)
Two Vercel projects use this repo. `madvert-ecom-stack` runs live storefront tracking in lean mode (`MT_MODE=lean`, no
database); do not change its settings for the ERP. `madvert-erp` runs everything else in full mode:
- Database: Supabase project "Madvert ERP" (Mumbai). The app connects through the transaction pooler as its own role
  `madvert_app` (login, bypassrls, member of `authenticated` and `service_role`, owns the app schemas), not as `postgres`.
- Build command: `node scripts/migrate.mjs && next build`. New migrations are applied on deploy, each once.
  `MIGRATIONS_SKIP_STORAGE=1` is set because only `postgres` can create policies on `storage.objects`; when a new migration
  has a storage block, the build log says so and it must be run once in the SQL editor.
- Until the repo is connected in that Vercel project (Settings > Git), a push does not deploy it: run `vercel deploy --prod`.
- Staff logins: Supabase > Authentication > Users > Add user (Auto Confirm), then invite the same email under Team.

## Rollback
Admin: Settings → pause all automations (emergency stop) and keep messaging off. Theme: republish the previous
theme (or remove the header/footer links in the editor). App: Vercel instant rollback. Database migrations are
additive; no destructive migration is included.

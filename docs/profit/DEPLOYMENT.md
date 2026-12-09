# Deployment

Madvert Profit deploys with the Madvert stack app (see `docs/DEPLOYMENT.md`); there is no separate service.

1. **Database:** apply migrations to Supabase (`supabase db push`), including `20261209000100_profit.sql`. It creates
   the `profit` schema and the private `finance-documents` storage bucket.
2. **Environment (Vercel):** the existing variables, plus optionally `ANTHROPIC_API_KEY`,
   `PROFIT_AI_EXTRACTION_MODEL`, `GOOGLE_SERVICE_ACCOUNT_JSON`. See `.env.example`.
3. **Cron:** run `scripts/supabase-cron.sql` in Supabase (it schedules `/api/cron/profit-sheets` every 5 minutes with the
   Track jobs). `vercel.json` only has a daily safety net, because Vercel Hobby allows daily crons only.
4. **First use:** sign in, open `/profit`, create (or pick) the brand, enter opening balances.

Nothing here has been deployed from this branch yet.

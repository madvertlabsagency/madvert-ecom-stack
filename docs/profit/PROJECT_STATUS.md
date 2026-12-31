# Project status (8 December 2026)

## Done (Phase 1 foundation, and most of Phase 2)

- `profit` schema with a database-enforced double-entry ledger, RLS and audit.
- Founder app at `/profit`: dashboard, sales, expenses, bank & cash, money we owe, money owed to us, suppliers,
  products and costs, returns and damage, all transactions, ledger, reports, receipt inbox, setup, integrations, settings.
- 9 reports with PDF, Excel and CSV export.
- Receipt inbox with AI extraction (needs a key) and Google Sheets sync (needs a service account).
- Tests: 48 unit, 44 database (including the full worked month with hand-checked figures), 11 browser end-to-end
  (Track's 8 plus Profit's 3).

## Waiting on you

1. **Finance OS:** where is it? It is not in the connected repositories. Until we see it, Profit keeps its own ledger.
2. **Deploy:** apply migrations to the Supabase project and deploy this branch on Vercel (after review).
3. **Anthropic API key** for receipt reading, and a monthly AI budget.
4. **Google service account** and the "Earthly Elementals — Financial Master" workbook shared with it.
5. Later: Meta developer app + read-only token; which email marketing provider you use.

## Next

- Phase 2 remainder: Sheets summary tabs, Drive archive, pricing calculator, AI Advisor, daily briefing, reminders.
- Phase 3: Shopify payouts, Track courier/COD contract, bank statement import and reconciliation.
- Phase 4: Meta and Google Ads spend. Phase 5: forecasting, budgets, health score.

# Google Sheets ("Earthly Elementals — Financial Master")

**Status:** built and tested against a fake Sheets API; **not connected to a real workbook yet** (needs a Google
service account).

## How it works

- One-way: the app writes; edits in the sheet never change the books. Written tabs get a warning-only protection.
- Every posted or voided record is queued (`profit.sheet_outbox`) in the same transaction that posts it, with a
  version number. A job every 5 minutes (`/api/cron/profit-sheets`, scheduled by Supabase Cron; see DEPLOYMENT.md) writes the latest version of each record,
  **updating its existing row in place** (matched by Record ID in column A) or appending a new one. No duplicates.
- Failures (quota, permissions) are kept and retried on the next run; the error shows on the Integrations page.
- Tabs are created on first use from the 26 defined tabs: Executive Summary, Sales, Offline Sales, Expenses,
  Suppliers, Vendors, Purchases, Accounts Payable, Accounts Receivable, Bank & Cash, Meta Ads, Email Marketing,
  Influencer Marketing, Courier Costs, COD Settlements, Returns & Damage, Product Costs, Inventory Value, Tax Register,
  P&L, Balance Sheet, Cash Flow, Forecasts, Budgets, Reconciliation, Audit References.
  Today transaction records are written (to Sales, Offline Sales, Expenses, Meta Ads, Courier Costs, Purchases,
  Returns & Damage, Bank & Cash and similar); the summary tabs (P&L, Balance Sheet, Cash Flow, Executive Summary)
  are Phase 2 work.

## Setup (about 10 minutes)

1. In Google Cloud Console, create a project (or use one), enable the **Google Sheets API**, and create a
   **service account**. Create a JSON key for it.
2. Put the whole JSON in the server environment variable `GOOGLE_SERVICE_ACCOUNT_JSON` (Vercel → Settings →
   Environment Variables). Never commit it.
3. In your Google Drive, create a spreadsheet named **Earthly Elementals — Financial Master** and share it with the
   service account's email (shown on Madvert Profit → Integrations) as **Editor**.
4. Paste the sheet link on Integrations → Google Sheets → Connect and test. It shows Connected only after it
   actually read the workbook. Existing records are queued and written on the next sync (or press Sync now).

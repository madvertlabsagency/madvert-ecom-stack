# Feature checklist

Honest status of every feature in the Madvert Profit brief. ✅ done · 🟡 partial · ⬜ not started · — not applicable. "Production" is ⬜ or 🟡 everywhere because nothing has been deployed from this branch yet.

| Feature | Frontend | Backend | Database | Integration | Tests | Production | Blockers |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sign-in, roles, brand switcher (shared with Track) | ✅ | ✅ | ✅ | — | ✅ | 🟡 needs deploy |  |
| Brand setup, books initialisation, chart of accounts | ✅ | ✅ | ✅ | — | ✅ | 🟡 needs deploy |  |
| Opening balances (money, stock, assets, supplier balances) | ✅ | ✅ | ✅ | — | ✅ | 🟡 needs deploy |  |
| Founder dashboard: Money In/Out/Available, We Owe, Owed to Us, Today's Profit, trend, expense chart | ✅ | ✅ | ✅ | — | ✅ e2e | 🟡 needs deploy |  |
| Period picker (today … financial year, custom), drill-down to records | ✅ | ✅ | — | — | ✅ | 🟡 |  |
| Record Sale (channels, discounts, shipping, tax, part-paid, order number) | ✅ | ✅ | ✅ | — | ✅ e2e | 🟡 |  |
| Add Expense / purchase / equipment by category, tax, due date, foreign currency | ✅ | ✅ | ✅ | — | ✅ e2e | 🟡 |  |
| Approval workflow (save for approval, approve) | 🟡 | ✅ | ✅ | — | ✅ | 🟡 | Automatic approval limits and approver roles not built |
| Pay Supplier (oldest first or specific bill, advances, bank fee, FX settle) | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Receive Payment from customers | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Add Capital, Owner Withdrawal, Transfer Money | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Bank, cash and wallet accounts with balances | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Vendors: list, balances, next due, statement | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Customers owing money (receivables) | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Double-entry ledger, balanced/immutable/locked by the database | ✅ ledger view | ✅ | ✅ | — | ✅ | 🟡 |  |
| Void with reversal, period close and reopen | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Multi-currency (integer minor units, FX gain/loss) | 🟡 | ✅ | ✅ | — | ✅ | 🟡 | Rates entered by hand; no rate feed |
| Products and effective-dated costs (components) | ✅ | ✅ | ✅ | — | ✅ e2e | 🟡 |  |
| Product profitability | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Returns, RTO, damage, stock loss | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Reports: P&L, balance sheet, cash flow, trial balance, sales, expenses, products, payables, vendor statement (9 of 26) | ✅ | ✅ | — | — | ✅ | 🟡 | Other 17 reports not built |
| Exports: branded PDF, Excel, CSV | ✅ | ✅ | — | — | ✅ e2e | 🟡 |  |
| Receipt inbox with duplicate detection | ✅ | ✅ | ✅ | — | ✅ | 🟡 needs Storage bucket on deploy |  |
| AI receipt extraction (Anthropic, schema output, budget, usage log, human review) | ✅ | ✅ | ✅ | 🟡 not live-tested | 🟡 unit-level | ⬜ | ANTHROPIC_API_KEY |
| Google Sheets one-way sync (26 tabs defined, outbox, update in place, retry) | ✅ | ✅ | ✅ | 🟡 fake API only | ✅ | ⬜ | Google service account + workbook |
| Google Sheets summary tabs (P&L, Balance Sheet, Executive Summary) | ⬜ | ⬜ | — | ⬜ | ⬜ | ⬜ | Phase 2 |
| Google Drive receipt archive | ⬜ | ⬜ | — | ⬜ | ⬜ | ⬜ | Phase 2 |
| Integrations centre with honest statuses | ✅ | ✅ | — | — | 🟡 | 🟡 |  |
| Finance audit log | ✅ | ✅ | ✅ | — | ✅ | 🟡 |  |
| Command palette / search | ✅ | ✅ | — | — | 🟡 | 🟡 |  |
| Shopify orders as sales | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |  |
| Shopify payout import | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Phase 3 |
| Madvert Track courier charges, RTO, COD settlements | ⬜ | ⬜ | 🟡 source columns | 📄 contract v1 | ⬜ | ⬜ | Phase 3; courier docs in Track |
| COD reconciliation | ⬜ | ⬜ | 🟡 COD receivable account | ⬜ | ⬜ | ⬜ | Phase 3 |
| Bank statement import and matching | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Phase 3 |
| Meta Marketing API spend import, ROAS | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Meta app + token (Phase 4) |
| Meta Ads MCP (optional) | ⬜ | ⬜ | — | ⬜ | ⬜ | ⬜ | Choose a trusted server |
| Google Ads spend | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Phase 4 |
| Email marketing cost and revenue | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Provider not chosen |
| Marketing profitability (influencers, campaigns) | 🟡 categories | 🟡 | 🟡 | — | — | ⬜ | Needs ad/email imports |
| Pricing calculator (target margin, break-even ROAS) | ⬜ | ⬜ | — | — | ⬜ | ⬜ | Phase 2 |
| AI Advisor (questions about your numbers) | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | ⬜ | Phase 2 |
| Business health score | ⬜ | ⬜ | ⬜ | — | ⬜ | ⬜ | Phase 2 |
| Forecasting (cash runway, sales) | ⬜ | ⬜ | ⬜ | — | ⬜ | ⬜ | Phase 5 |
| Budgets vs actual | ⬜ | ⬜ | ⬜ | — | ⬜ | ⬜ | Phase 5 |
| Daily briefing | ⬜ | ⬜ | ⬜ | — | ⬜ | ⬜ | Phase 2 |
| Automations (24 in the brief) | 🟡 | 🟡 6 built | — | — | 🟡 | ⬜ | See AUTOMATIONS.md |
| AI cost management (budget, usage log) | 🟡 settings | ✅ | ✅ | — | 🟡 | 🟡 |  |
| Finance OS integration | — | — | — | ⬜ | — | ⬜ | Repository not available to us |
| Multi-brand (SewLoomCraft, Markhor Patches) | ✅ | ✅ | ✅ | — | ✅ | 🟡 | Create the brands when ready |
| Design system (navy/electric/cyan, Manrope/Geist) | ✅ | — | — | — | — | 🟡 |  |

## First demonstration (brief section 41)

| Step | Status |
| --- | --- |
| 1 Log in | ✅ |
| 2 Create Earthly Elementals | ✅ (e2e) |
| 3 Opening balances | ✅ (e2e) |
| 4 Owner capital | ✅ (db test) |
| 5 Add supplier | ✅ |
| 6 Raw material purchase on credit | ✅ (e2e) |
| 7 Supplier payment | ✅ (db test) |
| 8 Product costs | ✅ (e2e) |
| 9 Record a sale | ✅ (e2e) |
| 10 Ad expense | ✅ (e2e) |
| 11 Courier expense | ✅ (db test) |
| 12 Return / damage | ✅ (db test) |
| 13 Profit and margins | ✅ |
| 14 Supplier balances | ✅ (e2e) |
| 15 P&L | ✅ (e2e) |
| 16 Balanced balance sheet | ✅ (e2e) |
| 17 Branded PDF | ✅ (e2e) |
| 18 Receipt upload + AI extraction | 🟡 upload works; AI needs ANTHROPIC_API_KEY |
| 19 Sync to Google Sheets | 🟡 built and tested against a fake API; needs a service account |

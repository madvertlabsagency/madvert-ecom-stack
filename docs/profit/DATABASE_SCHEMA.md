# Database schema (`profit`)

Migration: `supabase/migrations/20261209000100_profit.sql`. All tables carry `brand_id` and have RLS.

| Table | Purpose |
| --- | --- |
| `brand_settings` | Reporting currency, financial-year start month (default July), books locked through date, accountant view, AI on/off and monthly budget (USD cents), margin target |
| `accounts` | Chart of accounts: code, name, type (asset/liability/equity/income/expense), `report_group` (money, receivable, inventory, revenue, contra_revenue, cogs, variable_cost, operating_expense, ...), `system_key`, `money_kind` for bank/cash/wallet |
| `categories` | Founder-facing expense categories mapped to an account and a treatment (expense, inventory, asset) |
| `parties` | Vendors and customers (unique name per brand and kind), payment terms |
| `products`, `product_costs` | Products and effective-dated unit costs with components (raw material, packaging, labour, lab testing, ...) |
| `transactions` | Business documents: sale, purchase, expense, asset purchase, supplier/customer payment, capital, withdrawal, transfer, opening balance, return, stock loss. Status draft / pending_approval / posted / void; idempotency key; external order ref; FX fields |
| `transaction_lines` | Line items: product, quantity, unit price, discount, tax, unit cost snapshot, return condition, source sale line |
| `allocations` | Which payment or return settles which bill or sale |
| `journal_entries`, `journal_lines` | The ledger. Debit XOR credit per line, positive minor units, original currency kept |
| `counters` | Per-brand gap-free numbering: documents by kind (S-0001 sales, P-0001 purchases, E-, SP-, ...) and journal entries (1, 2, 3, ...) |
| `documents` | Receipt inbox: file hash (duplicate detection), extraction JSON, review status |
| `ai_usage` | Each AI call: model, tokens, cost in micro-dollars |
| `sheet_connections`, `sheet_outbox` | Google Sheets connection and versioned outbound rows |

## Integrity enforced by the database

- **Balanced entries:** deferred constraint triggers reject any entry whose debits and credits differ, that has fewer
  than two lines, or that mixes brands. Checked at commit, so an operation can add lines in any order.
- **Immutable ledger:** journal rows cannot be updated or deleted. Corrections are reversing entries (one reversal per entry).
- **Closed periods:** nothing can be posted on or before `books_locked_through`.
- **No double counting:** unique live `external_order_ref` per brand, unique `(source_system, source_ref)`, unique
  idempotency key per brand.

## Row-level security

`finance_read` on every table: `core.can_brand(brand_id, 'finance')`, true for owner, admin and finance roles.
There are no insert/update/delete policies: all writes go through `staffAction`. Receipt files are in the private
`finance-documents` storage bucket, served only through 60-second signed URLs after the same check.

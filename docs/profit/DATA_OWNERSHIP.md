# Data ownership

One authoritative place for each kind of data. Everything else reads from it or receives a copy.

| Data | Source of truth | Others |
| --- | --- | --- |
| Login, organizations, brands, roles, audit | `core` schema (shared with Madvert Track) | Profit and Track both read it |
| Journal, financial statements, balances | **Madvert Profit ledger** (`profit.journal_*`) until Finance OS is reviewed | Google Sheets receives a one-way copy |
| Suppliers, bills, supplier payments | Madvert Profit | |
| Product costs (effective-dated) | Madvert Profit | Shopify unit cost may be imported later as a suggestion, never silently |
| Orders, refunds, payouts | Shopify | Orders reach Profit through Track's import and are booked as sales (`shopify.ts`); refunds of money only and payouts are recorded by hand. A manual sale with the same Shopify order number is never booked twice |
| Shipments, courier charges, RTO, COD settlements | Madvert Track (one courier integration) | Profit will receive them through the Track contract; it never calls couriers itself |
| Ad spend | Meta Ads Manager | Profit will import daily spend read-only (Phase 4); invoices recorded manually meanwhile |
| Purchase orders, goods received, warehouses, production | Madvert Supply | Supply sends finance requests (contract supply.finance.v1): goods-received become Profit bills awaiting approval (`source_system='supply'`); write-offs and production cost use `recordInventoryAdjustment`. Suppliers are `profit.parties`, linked 1:1 from Supply |
| Google Sheets workbook | A mirror, never a source | Edits in the sheet do not change the books |

## Finance OS

The brief mentions an existing Finance OS. It is not in the repositories connected to this project
(`madvert-ecom-stack`, `earthlyelementalstheme`), so it has not been inspected. Until it is:

- Madvert Profit keeps its own ledger, behind one module (`src/modules/profit/ledger.ts`).
- Once we can read Finance OS we decide, with you, one of: (a) Profit becomes the ledger and Finance OS data is
  imported as opening balances; (b) Finance OS stays the ledger and Profit posts to it through an adapter in
  `ledger.ts`; (c) Finance OS is retired. There will never be two ledgers that both claim to be right.

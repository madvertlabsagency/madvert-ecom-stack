# Data ownership

One owner per entity. "Reads" means a direct read inside the same database under RLS; "requests" means a contract call.

| Entity | Owner | Table(s) | Other modules |
|---|---|---|---|
| Users, organizations, brands, roles | Core | `core.*` | everyone reads |
| Shopify connection and tokens | Core | `core.stores`, `core.integration_connections`, `core.integration_secrets` | Track uses it; Supply reads the orders Track imports; pushing stock to Shopify is not built |
| Customer orders and shipments, couriers, COD settlement | Track | `track.*` | Executive reads COD/exceptions |
| Chart of accounts, journal, bills, payments, P&L | Profit | `profit.*` | Supply requests via `supply.finance.v1` |
| Financial identity of a supplier (vendor/party) | Profit | `profit.parties` | Supply links its supplier profile 1:1 (`supply.suppliers.profit_party_id`, unique) |
| Product financial record and cost history | Profit | `profit.products`, cost tables | Supply items link by `profit_product_id` |
| Procurement profile of a supplier (lead time, MOQ, scores, prices) | Supply | `supply.suppliers`, `supplier_items`, `supplier_prices` | — |
| Physical stock (quantities by warehouse, bucket, lot) | Supply | `supply.movements`, `supply.balances`, `supply.lots` | Executive reads |
| Purchase orders, shipments, GRNs, QC, transfers, counts, damage | Supply | `supply.*` | Profit receives bills/write-offs as requests |
| BOMs, production orders, batches | Supply | `supply.boms`, `production_*` | Profit receives production cost as a request |
| Payments to suppliers | Profit | `profit.*` | Supply never pays; it only shows status read back from Profit |
| Ad accounts, campaigns, ads, daily ad insights | Growth | `growth.ad_accounts`, `campaigns`, `ads`, `insights_daily` | Executive reads; Profit keeps ad *invoices* (not double counted) |
| Order channel/campaign attribution | Growth | `growth.order_attribution` (one row per Track order) | — |
| Creatives, briefs, production, experiments, CRO, plans, research, knowledge, content | Growth | `growth.*` | — |
| Marketing alerts and change proposals | Growth | `growth.alerts`, `growth.change_proposals` | — |
| Competitor ad library, boards, creators, outreach, project members, text and pictures of our own ads | Lens (Madvert Analytics) | `lens.*` | Reads Growth's ad results; own results from a collector are written by Growth's `importAdRows`. Research keeps its own hand-picked `ad_records` |
| Customer record, identities, contact details, notes | Engage | `engage.customers`, `identities`, `customer_contacts`, `customer_notes` | Track keeps its own order contact fields; Engage links orders via `engage.order_links` |
| Marketing consent and suppression | Engage | `engage.consent_events`, `engage.suppressions` | Messaging modules (future) must check them |
| Segments, customer stats, duplicate reviews | Engage | `engage.segments`, `customer_stats`, `merge_candidates` | — |
| Support tickets | Engage | `engage.tickets`, `ticket_messages` | Refund/replacement decisions only; Profit books money |
| Product opportunities, scores, validation, feasibility estimates | Research | `research.opportunities`, `score_runs`, `feasibility` | Approved products become real only in Profit/Supply (by SKU) |
| Competitor database, prices observed, public ads, page snapshots | Research | `research.competitors`, `competitor_products`, `observations`, `ad_records` | Growth's `competitor_refs`/`research_items` stay for marketing notes; findings reach Growth via Growth's own functions |
| Voice of customer (reviews, themes), avatars, market profiles | Research | `research.review_observations`, `avatars`, `markets` | — |
| Supplier *candidates* (before they are suppliers) | Research | `research.supplier_candidates` | On approval Supply's `createSupplier` creates the real supplier; Research keeps only the link |
| Research evidence and compliance repository | Research | `research.evidence` | — |
| Requests to other departments | Research | `research.handoffs` (`research.handoffs.v1`) | Receiving team answers there |

## Rules

- Supply never inserts into `profit.*`. It calls Profit's own service functions (`recordBill`, `recordInventoryAdjustment`,
  `createParty`) which enforce Profit's rules (balanced entries, locked periods, approval states).
- Track's customer-facing data never enters Supply. Returns (RTO) will reach Supply as a request, not as a table copy.
- No module keeps a duplicate supplier list or product list. Creating a supplier in Supply creates (or links) the
  Profit party in the same transaction.
- Growth never writes to `track.*`, `profit.*` or `supply.*`; it reads them through `growth.commerce.v1`
  (`src/modules/growth/commerce.ts`). Ad spend comes from the platforms; Profit's ad invoices are a reconciliation figure.
- Engage never writes to `track.*`, `profit.*`, `supply.*` or `growth.*`; it reads Track orders through
  `engage.commerce.v1` (`src/modules/engage/commerce.ts`) and CAC through Growth's `commandCenter`. Details:
  docs/engage/CUSTOMER_DATA_OWNERSHIP.md.
- Research never writes `track.*`, `profit.*`, `supply.*` or `growth.*` tables. It reads product costs (Profit), stock
  items (Supply) and unit-economics defaults (Growth) as labelled prefills, and creates records in other departments only
  through their service functions (`createSupplier`, `createBrief`, `createResearch`) or a `research.handoffs` row.

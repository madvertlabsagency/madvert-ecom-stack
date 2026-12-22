# Growth integration contracts

## `growth.commerce.v1` — Track, Profit, Supply → Growth (built, read-only)
`src/modules/growth/commerce.ts` reads, without copying:
- **Track**: orders, line items, shipments (delivered / RTO / in transit), courier and RTO charges, COD collections.
- **Profit**: product unit costs (effective-dated), ad-expense invoices (for reconciliation only), money balances
  (working capital for readiness), operating expenses.
- **Supply**: available, quality-hold and incoming stock per SKU, lead times, arrival dates.
Growth never writes to `track.*`, `profit.*` or `supply.*`. Demo brands read `growth.demo_orders` instead.

## Ad platforms → Growth
| Source | Status | Path |
|---|---|---|
| Meta Marketing API | Built, read-only, awaiting your token | `providers/meta.ts`, see META_INTEGRATION.md |
| Google Ads, TikTok, any platform | CSV import built; APIs need credentials | `providers/csv.ts`, see GOOGLE_ADS_SETUP.md |
| GA4, Search Console | Not built (need property access) | GA4_SETUP.md, SEARCH_CONSOLE_SETUP.md |
| Email provider | Not built (need provider + key) | `growth.email_stats` ready |

## Order attribution → Growth
CSV import today (ATTRIBUTION_RULES.md). Planned: Track's Shopify sync stores landing site / UTMs per order.

## Growth → Google Sheets (built, one-way)
"Marketing Master" spreadsheet, tabs: Daily Dashboard, Campaigns, Creatives, Experiments, Alerts, Change Approvals,
Content Calendar. Outbox `growth.sheet_outbox` with a row hash (unchanged rows are not re-sent), stable row numbers in
`growth.sheet_rows`. The sheet is never read back. Uses Profit's service account (`GOOGLE_SERVICE_ACCOUNT_JSON`):
share the spreadsheet with its email as Editor, paste the spreadsheet ID in Integrations, click Verify.

## Growth → ad platforms (not built, off)
No write calls exist. `live_writes_enabled` stays false; approved proposals are applied by a person.

## Growth → storefront (none)
CRO and landing-page work produce tickets for a theme feature branch and an unpublished theme.

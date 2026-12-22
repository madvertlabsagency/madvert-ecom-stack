# Madvert Growth — project status (2026-12-09)

## Works now (tested)
- `/marketing` in the ERP shell (alias `/growth`): 27 pages across Command Center, Advertising, Creative, Website &
  Conversion, Growth Channels, Strategy, Intelligence and Reports. Planned items are listed in FEATURE_CHECKLIST.md,
  not shown as empty pages.
- Profitability from real Track orders/deliveries, Profit product costs and Supply stock; platform ROAS, MER, delivered
  ROAS, contribution and cash kept apart; booked ad invoices not double counted.
- Meta read-only adapter (verify → sync → idempotent upsert), CSV import for other platforms and order attribution.
- Proposals/approvals with caps and emergency stop; no automatic spend, publishing or storefront changes.
- Optional AI assistant with read-only tools; rules fallback without a key.
- Reports (PDF/Excel/CSV/print) and the Google Sheets mirror.
- Demo workspace: 90+ days, 7 campaigns, 22 creatives, six scenarios, all fictional and labelled.

## Waiting on you
| Item | Needed for |
|---|---|
| Meta system-user token (`ads_read`) + ad account IDs, max daily budget per account | Live Meta data |
| Google Ads developer token, OAuth client + refresh token, customer ID | Google Ads API (CSV works today) |
| GA4 property ID + service account access | Funnel |
| Search Console property + service account access | SEO |
| Email provider name + read-only API key | Email performance |
| `ANTHROPIC_API_KEY` + monthly AI budget | AI answers (optional) |
| Spreadsheet ID shared with the service account | Sheets mirror |

## Known gaps
- Live attribution needs Track's Shopify sync to store landing site / UTMs; until then import the attribution CSV.
- Influencer deals have no entry form yet (demo data only).
- TikTok API, live ad-platform writes and a market-expansion page are not built.
- The e2e harness renders the tracking page from the theme repo's `sections/order-tracking.liquid`, which is not on the
  theme's `main` branch any more; run e2e with `THEME_DIR` pointing at a theme checkout that has it.

# Competitor monitoring

## What is recorded

- **Profiles** (`research.competitors`): website (deduplicated by domain), markets, categories, type, positioning,
  audience (always a hypothesis), price range, shipping and returns, trust signals, claims, strengths, weaknesses, our
  differentiation. Third-party figures only as text containing "estimate" with source and date.
- **Products and prices** (`competitor_products` + append-only `observations`): `observeProduct` creates a product on
  first sight (a *launch* observation) and records price, discount, offer and availability changes against the last
  observation. Re-recording identical values only moves `last_seen`.
- **Other changes**: messaging, homepage, shipping, content and review-trend notes (`observeNote`).
- **Ads** (`ad_records`): hook, angle, offer, CTA, format, links, first/last seen, deterministic pattern tags. Notes
  claiming ROAS, spend or profitability are refused unless labelled as estimates. "Brief original creative" sends the
  pattern (never the assets) to Growth as a brief.

## Collectors

`snapshotWatchlist` (scheduled job `watchlist_snapshots`, off by default) fetches the homepage of each watchlisted, real
competitor: checks robots.txt, records status, title, meta description, visible prices and a hash, and adds a
*homepage* observation when the title or description changes. User agent `MadvertResearchBot/1.0`. Product-page price
collection is not automated; prices are recorded by people.

## Alerts

Price change ≥ 10% in 14 days, launches and new offers on the watchlist, and stale research. Alerts are deduplicated per
subject and resolve themselves when the condition clears.

## Never

Estimate competitor revenue, spend, sales, profit or conversion rates; copy competitor creative; collect personal data
from public pages.

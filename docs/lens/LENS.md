# Madvert Lens

Creative analytics for our own ads and a research library of competitors' public ads. Routes `/lens`, schema `lens`, code `src/modules/lens`.
It is an original product by Madvert Labs: general creative-analytics features, our own name, design and wording.

## Who owns what

| Data | Owner | Notes |
| --- | --- | --- |
| Our ad results (spend, impressions, purchases) | `growth.insights_daily` | Lens only reads. `importAdRows` in Growth stores collector rows as source `csv` and never replaces an `api` row. |
| Text and picture links of our ads | `lens.own_ads` | From the Meta sync (`meta-creatives.ts`) or a collector. |
| Competitor brands, ads, sightings | `lens.competitors`, `competitor_ads`, `sightings` | Public facts only. At most the first 160 characters of the text; the full ad is a link to the Meta Ad Library. |
| Boards, labels, saved reports, marks | `lens.*` | Written through `growthAction`. Lens uses Growth's permissions. |

## Sources

- **Own ads**: connect Meta in `/marketing/integrations`. The Growth job reads results, then Lens reads pictures and text. Facebook picture links expire, so each sync replaces them.
- **Competitors**: a collector posts to `/api/lens/ingest` with a key from `/lens/settings`. `scripts/lens-motion.mjs` sends saved Motion results. Checked 2027-01-01: Meta's official
  [Ad Library API](https://developers.facebook.com/docs/graph-api/reference/ads_archive/) returns commercial ads only when they reached the EU or UK, so it cannot cover ads shown only in Pakistan.
- A source can lag. `data_through` is the last day the source checked a brand, and `last_seen_on` the last day it saw the ad. Days are counted to that day, never to today.

## Rules (`rules.ts`, no AI)

- **Days run**: launch day to stop day (or last seen day), both included.
- **Signal 0 to 100**: 60 for days run (full at the winner mark), 15 for running when last seen, up to 15 for impression rank among the running ads, up to 10 for relaunching the same message.
- **Likely winner**: ran for at least the winner mark (default 30 days). It is a signal. Spend, sales and ROAS of competitors are not public, and Lens never shows or estimates them.
- **Message (concept)**: ads with the same first 90 letters and digits. **Angle, hook, offer, language**: word rules on the public text. A video that says little in its text lands in "Other".
- **Own ads**: totals are added before any rate is worked out. Scores are percentiles in the current report; a row needs the minimum impressions and four comparable rows.
- **Launch analysis**: uses Growth's minimum spend and targets. Without a target nothing is called a winner.

## Collector endpoint

`POST /api/lens/ingest` with `Authorization: Bearer lens_…`. Bodies: `kind: "competitor"` (up to 500 ads) or `kind: "own"` (rows and creatives), see `ingest.ts`. Repeating a request changes nothing.
Send `activeIds` only with every running ad of the brand: ads missing from it are marked stopped. An empty list stops nothing. `GET` lists the brands to collect, including requested ones.
Keys are stored as a hash, belong to one brand, can only add ad data, and can be revoked.

## Not built

AI tagging of what is seen or said in a video, TikTok and YouTube, public share links without sign-in, and comments on creatives.

Tests: `tests/unit/lens.test.ts`, `tests/db/lens.test.ts`, `tests/e2e/lens.spec.ts`.

# Research source registry

Code: `src/modules/research/sources.ts`, page `/research/sources`. Availability was checked against each platform's own
documentation on **2026-12-15**. Recheck before building an adapter: these terms change.

| Source | Availability | What that means today | Status in the app |
|---|---|---|---|
| Google Trends | Limited | Official Trends API in alpha, early access by application only | Manual (CSV export) |
| Google Keyword Planner | Official API | Google Ads API keyword planning; needs an Ads account and developer token | Awaiting credentials, no adapter |
| Google Search | Limited | Custom Search JSON API is closed to new customers and ends 1 Jan 2027 | Manual |
| Google Shopping | No general API | No public API for other merchants' listings | Manual |
| Amazon listings and reviews | Limited | PA-API 5 is being retired in favour of the Creators API (affiliate accounts); no review text | Manual |
| Daraz | No general API | Seller APIs cover your own store only | Manual |
| Meta Ad Library | Limited | API covers political/issue ads globally and ads delivered in the EU; other ads only in the web library | Manual (record ads by hand) |
| TikTok Creative Center | No general API | Web tool only | Manual |
| YouTube | Official API | YouTube Data API v3 with an API key and quota | Awaiting credentials, no adapter |
| Reddit | Limited | Data API under Reddit's Data API terms; commercial use needs approval | Manual |
| Public social media | No general API | Platform terms restrict collection | Manual |
| Public competitor websites | Own collector | Homepage title/description snapshots of watchlisted competitors; robots.txt respected; no login, no CAPTCHA bypass | Built (schedule off by default) |
| Alibaba | No general API | No open product search API for buyers | Manual |
| Authorised research providers | Limited | Paid tools with their own terms; figures are third-party estimates | Manual (record as estimates) |
| Customer surveys | Internal | CSV import of answers | Built (import as observations) |
| Our Shopify data | Internal | Reviews/support exports | Built (CSV import); direct Shopify review sync not built |

Rules: a source is `connected` only after an authenticated test call succeeds; no adapter has been built yet, so none is.
No source is scraped behind logins, paywalls or CAPTCHAs. Data from any source is stored with its link and date.

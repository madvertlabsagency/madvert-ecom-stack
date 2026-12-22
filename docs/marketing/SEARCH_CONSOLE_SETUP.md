# Google Search Console

**Status: not connected.** `growth.seo_daily` (clicks, impressions, CTR, position by page and query) is filled only in
the demo workspace.

## To connect, provide
- The Search Console property (domain or URL prefix)
- Add the Google service account as a **restricted user** on the property

The adapter will read the Search Analytics API daily (read-only) for the last 3 days, upserting by (day, page, query).

# Google Analytics 4

**Status: not connected. The funnel page shows demo data in the demo workspace and "not connected" otherwise.**

The funnel (sessions → product views → add to cart → checkout → purchase) and page speed tables exist
(`growth.funnel_daily`, `growth.page_speed`). Filling them for a real brand needs the GA4 Data API.

## To connect, provide
- GA4 property ID
- Add the Google service account (the same one used for Sheets, `GOOGLE_SERVICE_ACCOUNT_JSON`) as a **Viewer** on the property

## Rules that will apply
- Read-only Data API reports by day; idempotent upserts.
- No personal data in URLs or event parameters: the UTM builder refuses emails, phone numbers and `name=`/`email=` style
  parameters, and Track's tracking page never puts customer data in the URL.
- GA4 purchase counts are compared with Shopify orders on the Tracking page (`ga4_purchase` check); Shopify stays the
  source of truth for orders and revenue.

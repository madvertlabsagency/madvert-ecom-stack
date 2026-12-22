# Google Ads

**Status: CSV import built; API adapter not built.**

The Google Ads API needs a developer token (approved by Google), an OAuth client and the customer ID. Without them we
cannot build or test a real adapter, and we do not fabricate one.

## Today
1. Marketing → Integrations → **Add a manual / CSV account** (provider Google Ads, currency, exchange rate if needed).
2. In Google Ads, download a campaign (or ad) report by day with the columns below, and import it.

| Column | Required |
|---|---|
| date (YYYY-MM-DD), campaign_id, campaign_name, spend, impressions | yes |
| clicks, link_clicks, purchases, purchase_value, reach, ad_id, ad_name | optional |

Re-importing the same file updates rows instead of duplicating them. Names containing emails or phone numbers are refused.

## To build the API adapter, provide
- Developer token (Basic access), OAuth client ID/secret and a refresh token for a read-only user
- Customer ID(s) (and manager account ID if applicable)
The adapter will follow the same rules as Meta: read-only, verified before "connected", idempotent upserts.

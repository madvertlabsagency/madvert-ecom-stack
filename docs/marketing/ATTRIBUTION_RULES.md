# Attribution rules

1. **Shopify (via Madvert Track) is the source of truth** for orders, revenue, deliveries and returns. Ad platforms
   are never the source of revenue.
2. **One attribution per order** (`growth.order_attribution`, primary key `order_id`): channel, campaign, UTM fields,
   discount code and method (`utm`, `discount_code`, `manual`, `shopify_journey`). Re-importing updates it, so an
   order can never be counted for two channels.
3. **Platform claims are shown, not summed.** Meta and Google purchases are kept per platform as "platform ROAS".
   The Attribution page compares the sum of claims with de-duplicated store orders (over-claim ratio); the
   `attribution_overlap` alert fires when claims exceed store orders by 30% (≥ 30 orders).
4. **Campaign figures** (CPA, delivered ROAS, contribution after ads) use store orders attributed to the campaign.
   Unattributed orders count in MER and the business totals only.
5. **Channel inference** for an imported row: campaign match on UTM name / external id / name first; otherwise
   source/medium (`facebook|instagram|meta` + paid → meta, else organic social; `google` + cpc → google_ads, else
   organic search; `tiktok`; `email|klaviyo|newsletter`; `influencer|creator`; any other source → referral;
   a discount code only → influencer; nothing → direct).
6. **No personal data**: rows with emails or phone numbers in UTM fields or discount codes are skipped and reported.

## How attribution gets in today

Madvert Track does not yet store the order's landing site / UTM parameters, so live attribution comes from
**Marketing → Attribution → Import** (CSV with `order_number, utm_source, utm_medium, utm_campaign[, utm_content,
discount_code]`, e.g. a Shopify orders export). Orders are matched to Track by order number.

**Planned integration point:** Track's Shopify sync to save `landing_site`, `referring_site` and the customer journey
summary for each order, written to `growth.order_attribution` with method `shopify_journey`. That is a Track change and
is not part of this PR.

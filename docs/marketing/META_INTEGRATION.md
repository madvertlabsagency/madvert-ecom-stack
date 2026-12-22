# Meta (Facebook/Instagram) integration

**Status: built, read-only. Not yet verified against a live account** (needs your token).

Built from Meta's official Marketing API documentation:
- Insights: `GET https://graph.facebook.com/{version}/act_{AD_ACCOUNT_ID}/insights` —
  https://developers.facebook.com/docs/marketing-api/insights
- Ad account fields: https://developers.facebook.com/docs/marketing-api/reference/ad-account/
- Default version `v27.0` (`META_API_VERSION`), base `META_GRAPH_API_BASE`.

## What it does

1. **Save** (Integrations page): ad account ID + a system-user access token with `ads_read`. The token is encrypted
   (AES-256-GCM) into `core.integration_secrets`. The account is `pending_verification`.
2. **Verify**: one real call (`act_…?fields=name,currency,timezone_name,account_status`). Only success sets
   `connected` and records the account's real currency and timezone. Failure sets `error` with Meta's message.
3. **Sync**: daily insights at campaign and ad level (`time_increment=1`, `limit=500`, cursor paging) for the last 3
   days, every run, because Meta restates recent days. Upserts on (level, entity, day), so re-running never duplicates.
   Campaigns, ad sets and ads are created or renamed from the rows.
4. **Schedule**: `scripts/supabase-cron.sql` job `growth-sync` every 30 minutes calls `/api/cron/growth`; Vercel's
   daily cron is the fallback. Use "Sync now" for a longer backfill.

## Rules

- The token travels only in the `Authorization: Bearer` header (never in a URL), and is decrypted only on the server.
- Purchases come from exactly one action type, in priority `omni_purchase` → `purchase` →
  `offsite_conversion.fb_pixel_purchase`, so the same purchase is never counted twice.
- Amounts are parsed from Meta's decimal strings and rounded half-up on the string; no floats.
- Accounts in another currency need an exchange rate to the brand currency; the sync refuses without one.
- Rate limits (codes 4, 17, 32, 613, 80000–80014): up to 3 retries with backoff, then the run stops and the account
  stays `connected` for the next run. Other errors set the account to `error` and raise the `sync_error` alert.
- **Nothing writes to Meta.** Budget/pause changes are proposals; a person applies them in Ads Manager.

## What you need to provide

1. In Meta Business Settings, create a **system user**, assign it the ad account(s) with "View performance".
2. Generate a token for the system user with the `ads_read` permission (no `ads_management`).
3. Paste the ad account ID (`act_…`) and the token in **Marketing → Integrations**, set a maximum daily budget per
   account, click **Verify**.

Tested with a stand-in for the Graph API (`tests/db/growth.test.ts`): failed verification, success, idempotent sync,
rate limit handling, encrypted token storage.

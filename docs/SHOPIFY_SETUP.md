# Shopify setup (Earthly Elementals)

Everything here is done on the **unpublished test theme first**. Merging the theme repo's `main` deploys live.

## 1. App in the Shopify Dev Dashboard
1. dev.shopify.com → Apps → Create app (owned by the same organization as the store). Name it something neutral
   (customers never see it; the App Proxy path is `/apps/track`).
2. Fill `shopify.app.toml` placeholders (`client_id`, `application_url`, webhook and proxy URLs = your Vercel admin
   deployment) and run `shopify app deploy` to release the configuration (scopes, webhooks, App Proxy).
3. Scopes (read-only first): `read_orders`, `read_merchant_managed_fulfillment_orders`, `read_products`,
   `write_app_proxy`. Add `read_all_orders` only if you want history older than 60 days.
   **Write-back of branded links** additionally needs `write_merchant_managed_fulfillment_orders` (or the
   `write_third_party_fulfillment_orders` scope matching who fulfils). Add it only when you approve write-back.
4. **Protected customer data**: request access for name, email and phone (needed to verify lookups and to send
   notifications). Without it Shopify omits those fields and lookups by contact won't match.
5. Install the app on the store. Copy **Client ID** and **Client secret** into Vercel as `SHOPIFY_CLIENT_ID` /
   `SHOPIFY_CLIENT_SECRET` (server only). The secret also verifies webhooks and App Proxy signatures.
6. Access tokens come from the client-credentials grant (`POST https://{shop}/admin/oauth/access_token`), last 24h,
   are cached encrypted and refreshed automatically. No token is ever stored in the theme.

## 2. Connect in the admin
**Simplest:** Company → **Connections** → paste the store address, Client ID and Client secret. They are tested, stored
encrypted for that store, and the last 60 days of orders import at once; changes are then picked up every 15 minutes even
without webhooks. The steps below use server-wide credentials instead. Only `read_orders` is required: product and customer
IDs are requested only when `read_products` / `read_customers` were granted.

Admin → Shopify connections → add `r0ep6h-9p.myshopify.com` → **Verify connection** (marked verified only after a
live authenticated API call) → **Import orders** (default 60 days). New orders then arrive by webhook.

## 3. Webhooks (declared in shopify.app.toml)
orders/create, orders/updated, orders/cancelled, fulfillments/create, fulfillments/update,
fulfillment_events/create, refunds/create, app/uninstalled, plus the mandatory compliance topics. All go to
`/api/webhooks/shopify`, verified with HMAC-SHA256 over the raw body, stored once per `X-Shopify-Webhook-Id`.

## 4. App Proxy
Prefix `apps`, subpath `track`, URL `https://<admin-deployment>/api/proxy`. Storefront calls
`https://earthlyelementals.pk/apps/track/lookup` and `/apps/track/view`. Shopify adds `shop`, `timestamp`,
`logged_in_customer_id`, `path_prefix` and `signature`; we verify the signature and reject timestamps older than 5 min.

## 5. Theme (repo `earthlyelementalstheme`, branch `claude/project-thread-9por7x`)
1. `shopify theme push --unpublished` (or connect the branch to a new unpublished theme via the GitHub integration).
2. Online Store → Pages → Add page "Track your order", handle **`tracking`**, template **`page.tracking`**.
3. Online Store → Navigation → URL Redirects → **`/tracking` → `/pages/tracking`**.
4. Theme editor → Order tracking section: set WhatsApp/support email; header and footer "Track your order" links are
   on by default (toggle in Header and Footer section settings). Optionally add the link to the `footer` menu too.
5. In the admin, Brand management → Tracking page URL = `https://earthlyelementals.pk/pages/tracking`.
6. Test on the unpublished theme preview: lookup, a secure link from a shipment, mobile, checkout/cart unaffected.
7. Keep or redirect the old `/pages/track-order` page (it still works; a redirect to `/pages/tracking` is recommended).

## 6. Branded links in Shopify notifications (optional, later)
Turn on write-back only after a successful **Test on this shipment** in Shopify connections. It calls
`fulfillmentTrackingInfoUpdate` with `notifyCustomer: false`, so Shopify sends no extra email. Our webhook sync
ignores our own URL, so the courier URL is preserved.

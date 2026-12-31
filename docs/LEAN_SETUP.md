# Lean setup: branded tracking with Vercel only (no Supabase)

The tracking page on earthlyelementals.pk looks each order up **live**: the order and parcels from Shopify, and the
parcel's tracking history from **InstaWorld's Merchant API** (falls back to what the Insta Logistics app writes into
Shopify when no key is set or Insta is unreachable). Nothing is stored, so there is no database.

```
Customer ─▶ earthlyelementals.pk/pages/tracking (theme page)
         ─▶ earthlyelementals.pk/apps/track/lookup ──(Shopify App Proxy, signed)──▶ Vercel /api/proxy/lookup
                                                     ├─▶ Shopify Admin API: order, verify phone/email, tracking numbers
                                                     └─▶ InstaWorld API v2: /shipments/{tn}/events (cached 2 min)
```

**Why a server at all?** A theme page runs in the customer's browser. Reading someone's order and calling Insta needs
secret keys, and anything in the theme is public. The Vercel app is that small private piece (free plan, no upkeep).
One deployment serves every client store.

## Steps (about 15 minutes)

### 1. InstaWorld key
Insta portal → **API Access** → **New API Key** → copy it (shown once). It starts with `iw_`.
The Shopify app's "location key" does not work here.

### 2. Shopify app
1. [dev.shopify.com](https://dev.shopify.com) → **Apps** → **Create app** → name "Order Tracking".
2. **Versions → Create a version**:
   - App URL: `https://madvert-ecom-stack.vercel.app/` (your Vercel production URL, see step 3)
   - Scopes: `read_orders` (the COD order form also needs `write_orders`, `read_products`, `read_discounts`, see COD_FORM.md)
   - App proxy: prefix `apps`, subpath `track`, proxy URL `https://madvert-ecom-stack.vercel.app/api/proxy`
   - **Release**.
3. **Install app** → Earthly Elementals store.
4. **Settings** → copy **Client ID** and **Client secret**.

### 3. Vercel (project `madvert-ecom-stack` already exists and builds)
Settings → Environment Variables → Production:

| Name | Value |
|---|---|
| `MT_MODE` | `lean` |
| `SHOPIFY_SHOP` | `r0ep6h-9p.myshopify.com` |
| `SHOPIFY_CLIENT_ID` | from step 2 |
| `SHOPIFY_CLIENT_SECRET` | from step 2 |
| `INSTA_API_KEY` | from step 1 |
| `MT_BRAND_NAME` | `Earthly Elementals` |

Then Deployments → latest Production → **Redeploy**. Check `https://<production-url>/api/health` →
`{"ok":true,"mode":"lean"}` and `https://earthlyelementals.pk/apps/track/ping` → `{"ok":true}`.
(Production deploys from `main`, so PR #1 must be merged first.)

No encryption key is needed: secure tracking links are sealed with a key derived from the Shopify app secret.
Set `MT_ENCRYPTION_KEY` only if you want links to survive rotating that secret. Several stores: use one
`MT_LEAN_SHOPS` JSON value instead (`src/modules/track/lean/config.ts`), each with its own `instaApiKey`.

### 4. Theme (unpublished first; earthlyelementalstheme PR #22)
1. Online Store → Themes → **Add theme → Connect from GitHub** → branch `claude/project-thread-9por7x` (arrives unpublished).
2. Pages → **Add page** "Track your order", template `page.tracking` (handle becomes `tracking`).
3. Navigation → **URL Redirects** → `/tracking` → `/pages/tracking`.
4. Preview the unpublished theme → `/pages/tracking` → order number + phone of a booked Insta order.
5. When it looks right, merge PR #22 (that publishes to the live theme).

## What customers see
Order, each parcel with its courier (Leopards, TCS, M&P…) and tracking number, progress (Confirmed → Packed →
Dispatched → Out for delivery → Delivered), Insta's timeline (booked, picked up, in transit, out for delivery,
failed attempt, on hold, delivered, return), delay/failed-delivery notices, support contacts and recommendations.
Never shown: address, phone, email, payment, Insta claims or the courier's raw notes. No ETA: Insta does not send one.

## InstaWorld details (from their OpenAPI spec, `docs/couriers/instaworld/openapi.yaml`)
- Parcels are read by the tracking numbers on the Shopify fulfillment; if Shopify has none yet, by order number
  (`GET /shipments?ref_no=#1042`, then `1042`).
- Status map (`src/modules/track/lean/insta.ts`): BOOKING_IN_PROCESS→processing, BOOKED→ready for pickup,
  PICKED_UP, IN_TRANSIT, OUT_FOR_DELIVERY, DELIVERY_ATTEMPT_FAILED→delivery attempted, ACTION_REQUIRED/ON_HOLD→delivery
  delayed (Insta's wording shown), DELIVERED, RTO_*→returning/returned to sender, CANCELLED. CLAIM_* and UNKNOWN hidden.
- Limits: 60 per-parcel reads/min and 30 list calls/min per key; each parcel is cached for 2 minutes.
- Unverified until the first real booking: the exact `ref_no` the Insta Shopify app stores. The tracking-number path
  does not depend on it.

## Klaviyo: courier updates as events

InstaWorld has no webhooks, so `/api/cron/insta-klaviyo` asks Insta every 30 minutes for shipments updated in the last
2 hours (`GET /shipments?updated_since=`) and sends one Klaviyo event per shipment per status. The sync sends no
messages itself. Your Klaviyo flows decide what gets sent.

| Insta status | Klaviyo metric | Template |
| --- | --- | --- |
| PICKED_UP | Shipment Picked Up | (none yet) |
| IN_TRANSIT | Shipment In Transit | T02 |
| OUT_FOR_DELIVERY | Shipment Out for Delivery | T03 |
| DELIVERY_ATTEMPT_FAILED | Shipment Delivery Failed | T03b |
| DELIVERED | Shipment Delivered | T04 |

Each event carries `unique_id = <tracking number>:<status>`. Klaviyo keeps only the first event with that id, so
overlapping runs never send twice. Statuses older than 24 hours are skipped, which stops old orders from being
emailed on the first run.

Event properties: `order_number`, `tracking_number`, `courier`, `status`, `status_label`, `tracking_url` (a secure
link to /pages/tracking), `item_count`, `first_item`, `brand`. The profile carries email, phone (+92…) and first name.
No address or payment data is sent.

Setup:
1. Klaviyo → Settings → API keys → create a private key with **Events: Write** only.
   In Vercel, add `KLAVIYO_PRIVATE_KEY` with that key.
2. In Vercel, add `MT_STOREFRONT_URL=https://earthlyelementals.pk`.
3. In Vercel, add `CRON_SECRET` (any long random string), then redeploy.
4. GitHub → madvert-ecom-stack → Settings → Secrets and variables → Actions:
   - add `TRACK_URL` = `https://madvert-ecom-stack.vercel.app`
   - add `CRON_SECRET` = the same value as on Vercel.
5. Actions → "Courier updates to Klaviyo" → Run workflow. The log shows counts only: scanned, sent and skipped.
6. In Klaviyo, the metrics appear after their first event. Build each flow with the metric as its trigger and
   `tracking_url` as the button link. Keep the flows in draft until a test send has been checked.
   Then turn off Shopify's own "Out for delivery" and "Delivered" shipping notifications, so customers don't get both.

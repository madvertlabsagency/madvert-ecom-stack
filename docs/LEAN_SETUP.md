# Lean setup: branded tracking with Vercel only (no Supabase)

The tracking page on earthlyelementals.pk reads each order **live from Shopify**: order, parcels, tracking numbers and
the status updates your courier app (Insta World's "Insta Logistics") writes into Shopify. Nothing is stored, so no
database is needed. The admin dashboard, alerts, WhatsApp/email and COD reports are the "full" mode and can be
switched on later by adding Supabase; nothing has to be rebuilt.

```
Customer ──▶ earthlyelementals.pk/tracking (theme page)
          ──▶ earthlyelementals.pk/apps/track/lookup ──(Shopify App Proxy, signed)──▶ Vercel /api/proxy/lookup
                                                                                     ──▶ Shopify Admin API (live)
```

## 1. Vercel (one Madvert account serves every client store)
1. vercel.com → Add New → Project → import `madvertlabsagency/madvert-ecom-stack`.
   (A project already exists under the "earthly-elementals" team from the preview; you can keep it or create it under
   a Madvert team instead.)
2. Environment variables (Settings → Environment Variables, Production):
   | Name | Value |
   |---|---|
   | `MT_MODE` | `lean` |
   | `MT_ENCRYPTION_KEY` | 32 random bytes, base64. On a Mac: `openssl rand -base64 32`. Keep a copy: changing it invalidates shared tracking links |
   | `SHOPIFY_SHOP` | `r0ep6h-9p.myshopify.com` |
   | `SHOPIFY_CLIENT_ID` | from step 2 |
   | `SHOPIFY_CLIENT_SECRET` | from step 2 |
   | `MT_BRAND_NAME` | `Earthly Elementals` |
   For several client stores use one `MT_LEAN_SHOPS` JSON value instead (see `src/modules/track/lean/config.ts`).
3. Deploy, then open `https://<your-project>.vercel.app/api/health` → `{"ok":true,"mode":"lean"}`.

## 2. Shopify app (Dev Dashboard, ~10 minutes)
1. [dev.shopify.com](https://dev.shopify.com) → Apps → Create app → Start from Dev Dashboard → name "EE Order Tracking".
2. Versions → Create a version:
   - **App URL**: `https://<your-project>.vercel.app/`
   - **Scopes**: `read_orders` (add `read_all_orders` if customers should find orders older than 60 days)
   - **App proxy**: prefix `apps`, subpath `track`, URL `https://<your-project>.vercel.app/api/proxy`
   - Release.
3. Install app → choose the Earthly Elementals store → Install.
4. Settings → copy **Client ID** and **Client secret** into Vercel (step 1.2) and redeploy.
   Customer email/phone access (needed to verify lookups) is automatic for an app in your own organization.
5. Check: `https://earthlyelementals.pk/apps/track/ping` → `{"ok":true}`.

## 3. Theme (unpublished first; PR earthlyelementalstheme#22)
1. Online Store → Themes → Add theme → Connect from GitHub → branch `claude/project-thread-9por7x`. It arrives
   unpublished.
2. Pages → Add page "Track your order", handle `tracking`, template `page.tracking`.
3. Navigation → URL Redirects → `/tracking` → `/pages/tracking`.
4. Preview the unpublished theme → `/pages/tracking` → try a real Insta World order (order number + phone or email).
5. Check cart, checkout and Meta Pixel on the preview, then publish (or merge PR 22).

## What customers see
Order number, each parcel with Insta World tracking number and link, progress (Confirmed → Packed → Dispatched → Out
for delivery → Delivered), timeline of courier updates with city, ETA only if the courier app sent one, delay/failed
delivery notices, support contacts and product recommendations. If the courier app writes only the tracking number
(no status updates), the page shows "Ready for courier pickup" plus the courier link, never a made-up status.

## Limits of lean mode
- Rate limits are per server instance (still: order number **and** matching phone/email are always required).
- No staff dashboard, alerts, notifications or COD reports (full mode).

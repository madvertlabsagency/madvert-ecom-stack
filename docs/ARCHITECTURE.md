# Architecture

```
 Customer browser                       Shopify                               Madvert Track (Vercel, Next.js)            Supabase
 ───────────────                        ───────                               ──────────────────────────────            ────────
 earthlyelementals.pk/tracking ─301──▶ /pages/tracking (theme: order-tracking section)
   fetch POST /apps/track/lookup|view ─▶ App Proxy (adds signed query) ──────▶ /api/proxy/[...path]  ── asSystem ──▶ Postgres (core, track)
                                        Webhooks (orders, fulfillments…) ───▶ /api/webhooks/shopify  ── persist+enqueue
                                        Admin GraphQL API ◀── client-credentials token ── jobs / importer / write-back
 Courier or aggregator ───────────────────────────────────────────────────▶ /api/webhooks/courier/:provider/:connectionId
 Vercel Cron (1 min / 15 min) ─────────────────────────────────────────────▶ /api/jobs/run, /api/cron/sweep
 Staff browser ── Supabase Auth session ──────────────────────────────────▶ admin pages + server actions ── asUser (RLS)
                                                                          ──▶ Resend / WhatsApp Cloud API (when enabled)
```

## Modules (`src/`)
| Path | Responsibility |
|---|---|
| `core/db.ts` | Pool; `asUser` (sets JWT claims + `authenticated` role → RLS), `asSystem`, `staffAction` |
| `core/auth.ts` | Supabase Auth user → staff profile, brands, roles; bootstrap platform admins |
| `core/crypto.ts` | AES-256-GCM, tokens, HMAC, constant-time compare, contact hashing, masking |
| `core/jobs.ts` | Durable queue (`core.background_jobs`, `FOR UPDATE SKIP LOCKED`, backoff, dead letter) |
| `modules/track/status.ts` | 22 canonical statuses, progress stages, the `decide()` state machine |
| `modules/track/events.ts` | `recordEvent()`: dedupe, decide, attempts, exceptions, status-change job |
| `modules/track/shopify/*` | HMAC (webhooks + App Proxy), Admin API client, mapping, order/fulfillment sync, importer |
| `modules/track/couriers/*` | Adapter registry; `manual`, `generic` (signed webhook), Shopify-sourced |
| `modules/track/public.ts` | Customer lookup + allow-listed public view, rate limits |
| `modules/track/tokens.ts` | Secure tracking links (`#t=` fragment), rotation, expiry |
| `modules/track/notifications/*` | Templates, planning (consent, quiet hours, Shopify-native skip), Resend, WhatsApp |
| `modules/track/automations/engine.ts` | 12 rules, status-change handler, write-back, refresh, sweep |
| `modules/track/cod.ts`, `csv.ts` | COD status machine, settlement CSV, Finance OS export |
| `modules/track/analytics.ts` | Metric queries (definitions in docs/ANALYTICS.md) |
| `app/(admin)/*` | 21 admin pages (+7 shipment views) incl. the 13-step setup wizard, plus /login |
| `app/api/*` | See docs/API_DOCUMENTATION.md |
| `proxy.ts` | Next 16 middleware: admin only on `MT_ADMIN_HOSTS`, session refresh, login redirect |

## Key flows
**Shopify order → shipment.** Webhook verified on raw body → `core.webhook_events` (unique per webhook id) → job
`webhook.process` → `upsertShopifyOrder` creates/updates order, items, fulfillments and one shipment per tracking
number (placeholder shipment before fulfillment) → `recordEvent` for Shopify fulfillment statuses → status-change job →
automations (tracking link, notifications, exceptions, write-back).

**Customer lookup.** Theme JS → `/apps/track/lookup` → Shopify signs → `/api/proxy/lookup` verifies signature and
timestamp, resolves brand from `shop`, rate-limits, matches order number + email hash / phone hash (or logged-in
Shopify customer id), returns allow-listed view and a token (kept in `sessionStorage`).

**Secure link.** `https://earthlyelementals.pk/pages/tracking#t=<43-char token>`. The fragment never reaches a
server or Referer. `snippets/tracking-head.liquid` moves it to `sessionStorage` and strips it before
`content_for_header` loads analytics and the Meta Pixel.

**Multi-tenancy.** organizations → brands → stores/domains/themes; members with roles owner, admin, operations,
finance, support, viewer at org or brand level. Every brand-scoped table has RLS via `core.can_read_brand` /
`core.can_brand(brand, need)`.

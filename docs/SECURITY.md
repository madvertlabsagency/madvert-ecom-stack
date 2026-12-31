# Security

## Secrets
| Secret | Where it lives | Never |
|---|---|---|
| `DATABASE_URL`, `MT_ENCRYPTION_KEY`, `CRON_SECRET`, Shopify client secret, Resend/WhatsApp keys | Vercel env (server only) | in Git, theme files, browser bundles |
| Shopify access tokens, courier API keys/webhook secrets | `core.integration_secrets`, AES-256-GCM | readable by any staff role (no RLS policy grants access) |
| Supabase service-role key | not used by this app | in the browser |
Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` reach browsers; with `core`/`track` not exposed and
RLS denying `anon`, the anon key only allows signing in. The theme contains no keys at all.

## Customer data
- Lookup requires order number **and** matching email or full phone (hash of last 10 digits), or an opaque
  256-bit token. Order number alone never works; unknown order and wrong contact return the same answer.
- Rate limits: 8 lookups per IP per 15 min (shared ceiling of 300 when Shopify passes no shopper IP),
  5 per order number per hour, 60 link views per IP per 5 min. Failed lookups are audited without the full number.
- Public view is an allow-list: status, timeline, courier, tracking number, courier URL (https only), ETA only with
  a source, items, support links. No address, phone, email, payment data, notes, staff names or raw payloads.
- Links: token in the URL fragment (not sent to servers or in Referer); removed from the address bar before
  analytics/Meta Pixel load (best effort); stored as sha256 hash + ciphertext; brand-scoped; can be rotated
  (old link stops working); expire 120 days after the last parcel reaches a final state.
- Tracking page: `noindex,nofollow`; API responses `Cache-Control: no-store`, `X-Robots-Tag: noindex`,
  `Referrer-Policy: no-referrer`. Service data is rendered with `textContent` only.
- Retention: `track.apply_retention(days)` clears contact fields on old orders; Shopify compliance webhooks are verified and logged; redaction requests are
  fulfilled by the retention job and manual review (see PRODUCTION_READINESS).

## Staff and tenancy
- Supabase Auth sessions verified server-side with `getUser()` on every request.
- RLS on every table; staff queries run as `authenticated` with the user's JWT claims. Cross-organization reads and
  writes are denied (tests in `tests/db/rls.test.ts`).
- Admin UI served only on `MT_ADMIN_HOSTS`; customer-facing hosts get 404 for anything but APIs.
- Roles: owner/admin manage; operations operate; finance COD; support links and notes; viewer read-only.
- Append-only audit log for staff actions, corrections, connections, link issuance and failed lookups.

## Inbound requests
- Shopify webhooks: HMAC-SHA256 (base64) over raw body, constant-time compare; deduplicated by webhook id.
- App Proxy: Shopify signature (sorted params, hex HMAC) + 5-minute timestamp window.
- COD order form (`/apps/track/cod/*`, public): prices, stock and discounts are read from Shopify, never from the browser;
  signed one-order tickets, per-phone/network/store limits, no personal data in logs. See COD_FORM.md.
- Courier webhooks: per-connection secret, `X-Madvert-Signature: sha256=…`.
- Cron/job endpoints: `Authorization: Bearer $CRON_SECRET`.
- Security headers in `next.config.ts` (X-Frame-Options DENY, nosniff, no-referrer, restrictive Permissions-Policy).
  HSTS is applied by Vercel on its domains; add it for custom domains.
- Failed jobs retry with backoff and land in a dead-letter state visible in System health.

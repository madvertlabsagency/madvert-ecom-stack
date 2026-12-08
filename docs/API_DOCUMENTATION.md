# HTTP API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/proxy/lookup` (storefront: `/apps/track/lookup`) | Shopify App Proxy signature | Body `{order, contact}` → `{ok, view}`; errors `invalid` 400, `not_found` 404, `rate_limited` 429 |
| POST | `/api/proxy/view` (`/apps/track/view`) | App Proxy signature | Body `{token}` → `{ok, view}` |
| GET | `/api/proxy/ping` | App Proxy signature | Connectivity check |
| POST | `/api/webhooks/shopify` | Shopify HMAC | All Shopify webhook topics + compliance topics |
| POST | `/api/webhooks/courier/{provider}/{connectionId}` | Per-connection signature | Courier/aggregator events (docs/COURIER_INTEGRATION.md) |
| GET/POST | `/api/jobs/run` | Bearer CRON_SECRET | Durable job worker |
| GET/POST | `/api/cron/sweep` | Bearer CRON_SECRET | SLA, stale, COD overdue, refresh scheduling, retention |
| GET | `/api/health` | none | `{ok}` only |
| GET | `/api/admin/export/shipments` | Staff session (RLS) | CSV of the current shipment view (no contact details) |
| GET | `/api/admin/export/cod` | Staff with finance or operations | Finance OS export, CSV or `?format=json` |
| POST | `/auth/signout` | Staff session | Sign out |

## Public view shape
```ts
{ brand: { name, supportEmail, supportPhone, supportWhatsapp, supportUrl, storefrontUrl, returnPolicyUrl, shippingPolicyUrl, showPoweredBy },
  theme: { ...published designer settings },
  order: { number, placedAt, status, firstName } | null,
  items: [{ title, variant, quantity, productId, image }],
  shipments: [{ ref, status, label, stage, isException, isTerminal, courier, trackingNumber, courierTrackingUrl,
                estimatedDelivery: { date, source: 'courier' | 'shopify' } | null, lastUpdated, stale,
                events: [{ status, label, description, location, at }] }],
  steps: [{ stage, label }], token, generatedAt }
```

## Admin pages
Overview · All shipments (+ awaiting, in transit, out for delivery, delivered, failed, RTO views) · Shipment detail ·
New shipment · Delivery exceptions · Courier partners · COD reconciliation · Shipment analytics · Import CSV ·
Notification center · Notification templates · Automation rules · Brand management · Tracking page designer ·
Shopify connections · Courier connections · Setup wizard · Team and permissions · Audit logs · System health ·
Settings · Login. Server actions live next to their pages (`actions.ts`, `*-actions.ts`).

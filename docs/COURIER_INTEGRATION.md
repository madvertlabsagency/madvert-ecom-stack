# Courier integration

Couriers Earthly Elementals uses: **Leopards, PostEx, Trax, Insta World, manual**.

## Rule
No provider-specific adapter is written until the courier sends official API documentation (base URLs, auth, tracking
endpoint, status codes, webhook format, rate limits, sandbox). Public pages for these APIs are on unofficial mirrors,
which we do not use. Their registry entries stay `awaiting_documentation` and the admin says so.

## What works today
| Source | How |
|---|---|
| Shopify fulfillments | Tracking company/number/URL and Shopify shipment statuses (in_transit, out_for_delivery, delivered, failure, …) from webhooks |
| Manual | Staff add events in the shipment page (audited) |
| CSV import | Admin → Import CSV (shipments and status updates); formula-injection safe export |
| Generic signed webhook | Any aggregator or courier that can POST our documented format (below) |

## Generic webhook
`POST /api/webhooks/courier/generic/{connectionId}` with header
`X-Madvert-Signature: sha256=<hex HMAC-SHA256 of raw body with the connection secret>`.
```json
{ "events": [ { "tracking_number": "LE123", "status": "OUT_FOR_DELIVERY", "canonical_status": null,
  "description": "Rider assigned", "location": "Lahore", "occurred_at": "2026-12-08T10:15:00+05:00",
  "estimated_delivery_at": null } ] }
```
`status` is the provider's own code (`canonical_status`, if sent, must be one of our 22 codes). Duplicate deliveries are ignored by event dedupe keys; map it under Courier connections → status mappings. Unmapped codes are stored,
shown as `unknown`, and open an "unmapped status" exception instead of guessing.

## Adding a real adapter (when docs arrive)
Implement `CourierAdapter` in `src/modules/track/couriers/<code>.ts` (`verifyConnection`, `fetchTracking`, optional
`parseWebhook`, `fetchSettlements`), register it in `registry.ts`, add seeded status mappings from the documented code list, record
fixtures from the sandbox in `tests/`, and flip the provider to `available`. Shipment creation/booking with couriers
is out of scope until explicitly authorized.

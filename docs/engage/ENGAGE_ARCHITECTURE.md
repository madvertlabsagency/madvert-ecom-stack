# Madvert Engage — architecture

Madvert Engage ("Turn Customers Into Relationships.") is the sixth department of the Madvert ERP: one module inside this
repository, not a separate app. Route `/customers`, schema `engage`, service code `src/modules/engage`, pages
`src/app/customers`, shell `ErpShell module="customers"`.

```
 Shopify ──(Track's existing import + webhooks)──► track.orders / order_items / shipments
                                                     │  read-only contract engage.commerce.v1 (commerce.ts)
                                                     ▼
 sync.ts ── identity rules ──► engage.customers + identities + order_links + contacts + consent_events
                                                     │
 stats.ts ── metrics.ts (pure) ──► engage.customer_stats (lifecycle, RFM, risk, intervals)
                                                     │
 segments.ts (pure AND/OR evaluator) · support.ts (triage, SLA) · queries.ts (read models) · operations.ts (writes)
                                                     │
                                 /customers pages · CSV/PDF/Excel exports (Profit renderer)
 Growth ── commandCenter() ──► CAC on the Engage overview (read-only)
```

## Layers

| File | Role |
|---|---|
| `metrics.ts`, `segments.ts`, `support.ts`, `rules.ts` | Pure calculations; unit-tested; no DB, no AI |
| `commerce.ts` | `engage.commerce.v1`: orders from Track (live) or `engage.demo_orders` (demo) |
| `sync.ts` | Identity resolution and linking of Track orders; consent from Shopify's marketing checkbox |
| `stats.ts` | Recomputes `engage.customer_stats` (idempotent) |
| `queries.ts` | Read models: facts for segments, dashboard, Customer 360, Growth CAC |
| `operations.ts` | All writes: customers, notes, consent, suppression, merges, segments, tickets, privacy |
| `access.ts`, `context.ts` | `engageAction(user, brand, cap, fn)` and `requireEngage()` |
| `demo.ts` | Isolated fictional workspace |
| `reports.ts` | Report documents for PDF / Excel / CSV |

## Access

Capabilities (`engage.can(brand, cap)`): `read`, `operate`, `approve`, `configure`, `finance`, `contact`.
Owner/admin: all. Core `support` role: operate + contact. Core `operations`: operate. Core `finance`: finance.
Engage roles (`engage.role_grants`): crm_manager, support_lead, support_agent, retention_marketer, influencer_manager, analyst.
RLS: every table readable with `read`; `customer_contacts` only with `contact`; no write policies (writes only through
`engageAction`). Viewing full contact details is audited (`engage.contact.viewed`).

## Shopify

Phase 1 needs **no new Shopify scope**: Track already imports orders with the Shopify customer id, first name, contact
email/phone and `email_marketing_consent`. Importing full Shopify customer objects (tags, addresses, SMS consent) and
abandoned checkouts needs `read_customers` and (for checkouts) `read_orders` plus Shopify's protected customer data
approval (level 2 for name/email/phone). Those are not requested yet; request them only when a feature needs them and
the app's data-protection answers are ready. Engage never rebuilds checkout.

`customers/redact` and `customers/data_request` webhooks (already subscribed) now reach Engage
(`handleShopifyPrivacy`): redact erases matching customers; data requests are recorded for a person to fulfil.

## Definitions

- **Customer**: a record with at least one non-cancelled order. Records without orders are leads (prospects).
- **Revenue**: order totals of orders not cancelled and not returned to origin, less refunds where known (Track does not
  store refund amounts yet, so live refunds read 0 and the UI says so). Orders in another currency are counted, not summed.
- **New / returning in a period**: first valid order in the period / a valid order in the period after an earlier one.
- **Repeat purchase rate**: customers with 2+ valid orders ÷ customers with 1+ (all time).
- **AOV**: revenue ÷ revenue-earning orders.
- **Cohorts**: by month of first order; share with a second order within 30/60/90/180 days; immature cells flagged.
- **CAC**: from Madvert Growth's own engine (ad spend ÷ new customers in the period), never recomputed here.
- Provider-attributed figures (email revenue, influencer sales) are not mixed into these: they arrive in later phases
  and will be shown labelled as attribution.

## Decisions

1. Orders are not copied into Engage; customers link to Track orders (`order_links`). One owner per entity.
2. Stats are a recomputed cache, not a source of truth, so thresholds can change at any time.
3. Segments are evaluated in memory from facts. Fine for tens of thousands of customers; move to SQL if a brand grows past that.
4. Replies on tickets are **logged**, not sent, until a messaging provider is connected and approved.
5. Demo orders live in `engage.demo_orders` (guarded by a trigger) so demo data can never reach Track, Shopify or real reports.

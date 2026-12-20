# Feature checklist: Madvert Track

Every requirement from the **Master development prompt** (M) and the **Earthly Elementals architecture update** (A).
Nothing from either brief has been removed. Updated 8 Dec 2026.

**Status** is about the code: ✅ complete (backend + persistence + error handling + tests) · 🔌 built, awaiting
connection (credentials, approvals or courier docs; tested against local stand-ins only) · 🟡 partial · ⬜ not built.
**Live?** says whether it can run in production today once deployed: Yes / After setup (needs only our own
deployment: Supabase, Vercel, Shopify app) / Blocked (needs something from a third party).

Abbreviations: FE frontend · BE backend · DB database · Ext external dependency · Auto automation · T tests
(U unit, D database/integration, E end-to-end browser).

## A. Storefront tracking (architecture update)
| # | Requirement | Src | Status | FE | BE | DB | Ext | Auto | T | Live? |
|---|---|---|---|---|---|---|---|---|---|---|
| A1 | Tracking inside the existing EE Shopify theme; no separate site, storefront, theme or subdomain | A | ✅ | theme `sections/order-tracking.liquid` | App Proxy route | – | Shopify App Proxy | – | E | After setup |
| A2 | URL `earthlyelementals.pk/tracking` → `/pages/tracking` (Liquid page template + URL redirect) | A | ✅ | `templates/page.tracking.json` | – | – | Shopify admin redirect | – | E (redirect in harness) | After setup |
| A3 | Backend calls only through Shopify App Proxy | A | ✅ | `assets/order-tracking.js` | `/api/proxy/*` signature + timestamp check | – | App Proxy | – | D, E | After setup |
| A4 | Reuse header, footer, typography, buttons; fully responsive | A | ✅ | theme classes + tokens only, `order-tracking.css` | – | – | – | – | E (375 px, no overflow); theme check no new warnings | After setup |
| A5 | "Track your order" links in navigation and footer | A | ✅ | header icon + mobile menu link, footer link (editor toggles) | – | – | – | – | theme check | After setup |
| A6 | Support links, continue shopping, product recommendations | A | ✅ | WhatsApp/email/contact/policies, continue button, Shopify recommendations API | – | – | Shopify recommendations | – | E | After setup |
| A7 | No unnecessary Madvert branding to customers | A, M | ✅ | none in theme; `show_powered_by` default off | – | brands.show_powered_by | – | – | E | Yes |
| A8 | Lookup by order number + email or phone | A, M | ✅ | lookup form | `lookupOrder` (hashes, enumeration-safe) | orders.email_hash/phone_hash | – | – | D, E | After setup |
| A9 | Secure tracking link | A, M | ✅ | `#t=` handling, head snippet strips token | tokens.ts, `/view` | tracking_tokens | – | rule 4 | D, E | After setup |
| A10 | Show confirmation, packing, dispatch, live courier status, progress, timeline | A, M | ✅ | progress steps + timeline | public view | shipment_events | courier data (see C) | – | D, E | After setup (courier live status: Blocked) |
| A11 | ETA only when reliable | A, M | ✅ | shown with source label | only courier/Shopify ETA, hidden when terminal | shipments.estimated_delivery_* | – | – | D | Yes |
| A12 | Exceptions shown to customer | A | ✅ | issue message, stale notice | isException, stale flag | – | – | – | D, E | Yes |
| A13 | Tracking number + multiple shipments per order | A, M | ✅ | parcel cards "Parcel n of m", copy button | one shipment per tracking number | shipments | – | rule 2 | D, E | Yes |
| A14 | Never fabricate events or ETAs | A, M | ✅ | – | allow-list; unknown never applied; no ETA without source | – | – | – | U, D | Yes |
| A15 | Secrets server-side only; none in theme JS/Liquid/assets | A, M | ✅ | theme has no keys | env + encrypted secrets | integration_secrets | – | – | D (ciphertext check) | Yes |
| A16 | Feature branch, unpublished theme, never touch live theme | A | ✅ | branch `claude/project-thread-9por7x` | – | – | – | – | – | Process |
| A17 | Preserve checkout, cart, analytics, Meta Pixel, SEO, mobile | A | ✅ | only additive edits; head snippet only on tracking template | – | – | – | – | theme check, E | Verify on unpublished theme |
| A18 | Write branded URL back to Shopify fulfillments without duplicate notifications | A | 🔌 | Shopify connections: test + toggle | `writeBackTrackingUrl`, `notifyCustomer:false`, echo ignored | stores.writeback_* | write fulfillment scope approval | rule 4 | D (mock Shopify) | Blocked: scope approval |
| A19 | No Anthropic/OpenAI/AI-agent dependency | A, M | ✅ | – | – | – | – | – | package.json | Yes |
| A20 | Regression tests before release | A | ✅ | – | – | – | – | – | 31 U, 32 D, 8 E | Yes |
| A22 | Lean mode: branded tracking live from Shopify + InstaWorld Merchant API v2 (official spec), Vercel only, no database | A | ✅ | same theme page | `lean/*`, App Proxy route | none | Shopify app client ID/secret, INSTA_API_KEY | – | U (15), E (3) | After setup |
| A21 | Report routes, files, deployment, credentials, test results | A, M | ✅ | – | – | – | – | – | – | docs + PRs |

## B. Platform, tenancy, admin (master prompt)
| # | Requirement | Status | FE | BE | DB | Ext | Auto | T | Live? |
|---|---|---|---|---|---|---|---|---|---|
| B1 | Next.js App Router, TypeScript, Tailwind, shadcn-style UI, Zod, Recharts | ✅ | all pages | – | – | – | – | build | Yes |
| B2 | Supabase Postgres, Auth, RLS, Storage; Cron | ✅ (Supabase Cron for frequent runs; daily Vercel cron safety net) | login | auth.ts | migrations | Supabase project | cron | D, E | After setup |
| B3 | Organizations, brands, stores, staff, domains, themes | ✅ | Brands, Team | brand-actions | core.* | – | – | D, E | After setup |
| B4 | Roles owner/admin/operations/finance/support/viewer | ✅ | Team | can/assertCan + RLS | members tables | – | – | D | After setup |
| B5 | Custom domain verification | ✅ | Brands | DNS TXT check | brand_domains | DNS | – | – | After setup |
| B6 | 23 admin pages (overview, shipment views, exceptions, couriers, COD, analytics, import, notifications, templates, automations, brands, designer, Shopify, courier connections, setup, team, audit, health, settings, detail, new, login) | ✅ | 22 page routes + 7 shipment views | server actions | – | – | – | E (core flows) | After setup |
| B7 | 13-step setup wizard, steps complete only from stored state | ✅ | /setup | queries | – | – | – | E | After setup |
| B8 | Global search, filters, command palette, dark mode, brand switcher, inbox | ✅ | layout | – | staff_notifications | – | – | E (partial) | Yes |
| B9 | Tracking page designer with draft/publish, no HTML or scripts | 🟡 | /designer + preview | zod-validated settings | brand_themes | – | – | U | Admin side yes; the Liquid storefront takes look and copy from the Shopify theme editor instead (by design for EE) |
| B10 | Urdu language option for the tracking page | 🟡 | setting exists | – | – | – | – | – | Needs Urdu copy in theme locales (`ur.json`) |
| B11 | Demo data kept separate | ✅ | Settings: load/clear demo | demo.ts | is_demo flags | – | – | D | Yes |

## C. Shopify and couriers
| # | Requirement | Status | FE | BE | DB | Ext | Auto | T | Live? |
|---|---|---|---|---|---|---|---|---|---|
| C1 | Dev Dashboard app, client credentials grant, read-only first | 🔌 | Shopify connections | client.ts (token cache, throttle retry) | stores, integration_secrets | Client ID/secret, protected customer data | – | D (mock), E | Blocked: app credentials |
| C2 | Webhooks verified on raw body, persisted before ack, durable jobs, deduped, idempotent | ✅ | Health | webhook route, jobs | webhook_events, background_jobs | Shopify | rule 1 | D, E | After setup |
| C3 | Order import with pagination | 🔌 | Import button | importer.ts | sync logs | Shopify | – | D (mock, throttle) | Blocked: app credentials |
| C4 | Shipments created automatically from fulfillments | ✅ | – | sync.ts | shipments, fulfillments | Shopify | rule 2 | D, E | After setup |
| C5 | Courier adapter registry; generic aggregator, manual, CSV first | ✅ | Courier connections, Import | registry, generic, csv | courier_* | – | rule 3 | D | Yes |
| C6 | Leopards, PostEx, Trax, Insta World adapters | 🔌 | listed "awaiting documentation" | adapter interface ready | providers seeded | **official API docs + credentials** | – | – | Blocked: courier docs |
| C7 | TCS, M&P, BlueEx, CallCourier, DHL, FedEx, UPS | ⬜ | listed "planned" | – | seeded | docs | – | – | Not needed for EE yet |
| C8 | Scheduled courier refresh | 🔌 | – | refresh jobs + sweep | – | courier adapters | rule 8 | D | Blocked: courier docs (generic webhook works now) |
| C9 | 22 canonical statuses, normalization, no regression, audited corrections | ✅ | status badges, event form | status.ts, events.ts | statuses, mappings | – | rule 3 | U, D, E | Yes |
| C10 | External shipment creation/booking | ⬜ by instruction | – | – | – | – | – | – | Not authorized |

## D. Notifications, automations, COD, analytics
| # | Requirement | Status | FE | BE | DB | Ext | Auto | T | Live? |
|---|---|---|---|---|---|---|---|---|---|
| D1 | Email (Resend) adapter | 🔌 | templates, test send | channels.ts (idempotency key) | notification_* | Resend key + verified domain | – | D (mock) | Blocked: Resend |
| D2 | WhatsApp Cloud API template adapter | 🔌 | templates | channels.ts | notification_* | Meta token, phone number id, approved templates | – | D (mock) | Blocked: Meta |
| D3 | Delayed, failed-delivery, delivered, out-for-delivery alerts | 🔌 | templates | planNotifications | jobs/logs | channels above | rules 5–7, 9 | D | Blocked: channels |
| D4 | Idempotent sends, quiet hours, consent, no duplicate Shopify emails, messaging off until verified | ✅ | Settings | dispatch.ts | settings | – | – | U, D | Yes |
| D5 | Staff alerts (in-app inbox) | ✅ | inbox | engine | staff_notifications | – | rules 7, 11, 12 | D | Yes |
| D6 | 12 automation rules + emergency stop | ✅ | Automations, Settings | engine.ts | automation_rules/runs | – | all | D | Yes |
| D7 | Exceptions and RTO workflow | ✅ | Exceptions, RTO view | openException | shipment_exceptions | – | rules 6, 10 | D | Yes |
| D8 | COD reconciliation from settlement evidence (never assume delivered = paid) | ✅ | COD page, CSV import, evidence upload | cod.ts, csv.ts | cod_settlements, settlement_batches, storage | – | rule 11 | D | After setup |
| D9 | Courier settlement fetch via API | 🔌 | – | `fetchSettlements` interface | – | courier docs | – | – | Blocked: courier docs |
| D10 | Export to Finance OS, no competing ledger | ✅ | export buttons | /api/admin/export/cod (CSV/JSON) | – | Finance OS import | – | U (CSV safety) | Yes |
| D11 | Analytics with clear definitions, never fabricated | ✅ | Overview, Analytics, Couriers (Recharts) | analytics.ts | v_shipment_facts | – | – | D, E | Yes |
| D12 | Integration health monitoring, dead letters, retry | ✅ | System health | jobs | background_jobs, sync logs | – | – | D | Yes |

## E. Security
| # | Requirement | Status | Where | T |
|---|---|---|---|---|
| E1 | RLS everywhere; cross-organization denial | ✅ | migrations | D (rls.test.ts) |
| E2 | Encrypted credentials; never in Git or browser | ✅ | crypto.ts, integration_secrets | D |
| E3 | Rate limits on public endpoints | ✅ | public.ts | D |
| E4 | Audit trail | ✅ | audit_logs, write_audit | D, E |
| E5 | Dead-letter queue | ✅ | jobs | D |
| E6 | Tracking never by sequential order number alone; no PII; noindex; no tokens in analytics/referrers | ✅ | public.ts, tracking-head.liquid | D, E |
| E7 | Admin not exposed on customer-facing domains | ✅ | proxy.ts (`MT_ADMIN_HOSTS`) | – (config) |

## F. Documentation and definition of done
| # | Item | Status |
|---|---|---|
| F1 | README, CLAUDE.md, ARCHITECTURE, DATABASE_SCHEMA, SHOPIFY_SETUP, COURIER_INTEGRATION, DEPLOYMENT, AUTOMATIONS, SECURITY, API_DOCUMENTATION, PROJECT_STATUS, ANALYTICS, PRODUCTION_READINESS, .env.example, migrations, tests, demo fixtures | ✅ |
| DoD1 | Admin can log in | ✅ E (auth stand-in) · live after Supabase project |
| DoD2 | Create a brand | ✅ E |
| DoD3 | Create or import a shipment | ✅ E (Shopify webhook), D (CSV, manual) |
| DoD4 | Events persist | ✅ D, E |
| DoD5 | Secure link works | ✅ E |
| DoD6 | Customer page shows no PII | ✅ E |
| DoD7 | Status change reflected on customer page | ✅ E |
| DoD8 | Dashboard on real data | ✅ E |
| DoD9 | Cross-organization access denied | ✅ D |
| DoD10 | Builds and deploys to Vercel | 🟡 `next build` passes; deployment waits on the Vercel/Supabase projects |

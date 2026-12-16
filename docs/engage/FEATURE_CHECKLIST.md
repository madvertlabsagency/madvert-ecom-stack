# Madvert Engage — feature checklist

Legend: **Built** (works, tested) · **Partial** · **Designed, not built** (documented only; no page claims it works) ·
**Needs credentials/access**. Section numbers follow the original Engage brief.

| # | Area | Feature | Status |
|---|---|---|---|
| 1–2 | Platform | Department inside the ERP (`/customers`, `ErpShell`, shared login/brands/roles/audit) | Built |
| 3 | Overview | Command Center: customers, new/returning, repeat rate, AOV, revenue split, CAC from Growth, at-risk, tickets, priorities, segments | Built |
| 4 | CRM | Customer list with views (all, new, returning, VIP, lapsed VIPs, lapsed, wholesale, prospects), search by name/code/order # | Built |
| | | Customer 360: orders, stats, RFM, risk reasons, consent, tickets, notes, timeline; contacts only with `contact`, audited | Built |
| | | Add/edit customers (offline, WhatsApp, Instagram, wholesale, marketplace) with duplicate refusal | Built |
| | | Identity resolution (Shopify id → email → phone, contradiction guard), duplicate review and merge | Built |
| 5 | Shopify | Customers from Track's imported orders + email consent from Shopify's checkbox | Built |
| | | Full Shopify customer import, tags, SMS consent, abandoned checkouts | Designed, not built (needs `read_customers` + protected data approval) |
| | | Privacy webhooks `customers/redact`, `customers/data_request` | Built |
| 6–7 | Segments | Lifecycle stages, RFM, intervals, replenishment estimate, churn risk score (all thresholds configurable) | Built |
| | | Segment builder (AND/OR groups, 25+ fields), 13 built-in segments, consent filter, estimated opportunity | Built |
| 8 | Retention | Cohorts (30/60/90/180-day repeat), product repurchase, at-risk and win-back lists | Built |
| 9 | Inbox | Unified inbox across WhatsApp/Instagram/Facebook/email | Designed, not built |
| 10 | WhatsApp | Business API | Designed, not built (WHATSAPP_SETUP.md) |
| 11 | Email | Provider sync (Klaviyo/Shopify Messaging/…), deliverability | Designed, not built (provider not confirmed) |
| 12 | Campaigns | Campaign studio, sends | Not built (messaging off by design) |
| 13 | Automations | Lifecycle journeys | Designed, not built (CUSTOMER_LIFECYCLE_AUTOMATIONS.md); emergency stop switch exists |
| 14 | COD/RTO | Customer-level RTO and cancellation signals in risk score | Partial (confirmation flows stay in Track) |
| 15 | Support | Tickets, 13 categories, priority, SLA, assignment, internal notes, reopen, CSAT, approvals for refund/replacement | Built |
| | | Safety/legal/fraud escalation (English, Roman Urdu, Urdu), safety closes need `approve` | Built |
| | | Sending replies to customers | Not built (replies are logged) |
| 16 | AI support | Draft replies, knowledge base | Designed, not built (CUSTOMER_SUPPORT_AI.md) |
| 17 | Feedback | Surveys, reviews, NPS | Not built (CSAT on tickets only) |
| 18–20 | Loyalty, referrals, subscriptions | | Designed, not built (LOYALTY_RULES.md) |
| 21–26 | Influencers | Discovery, CRM, outreach, gifting, deliverables, affiliate profitability | Designed, not built (INFLUENCER_WORKFLOWS.md, AFFILIATE_CALCULATIONS.md) |
| 27 | Intelligence | Rule-based priorities on the overview | Partial; AI strategist not built |
| 28–30 | Simulator, alerts, daily briefing | | Not built |
| 31 | Consent | Append-only consent ledger with evidence, suppression list (hashed), opt-out wins | Built |
| 32 | Google Sheets | Mirror | Not built |
| 33 | Reports | Customers, retention, support, growth → PDF, Excel, CSV, print (pseudonymous; money only with `finance`) | Built |
| 34 | Demo | 152 fictional customers, Shilajit resin / gummies / Moringa journeys, 32 tickets, duplicates, opt-outs | Built (influencer demo not built) |
| 35 | Integrations | Integration center page with honest status of each provider | Built (all "not connected" except Shopify via Track) |
| 36 | Data ownership | One owner per entity, no copies of orders | Built (CUSTOMER_DATA_OWNERSHIP.md) |
| 38 | Security | Roles/capabilities, RLS, no write policies, audit, privacy erasure | Built |
| 39 | Design | Navy/blue/cyan ERP shell, no decorative emojis | Built |
| 40 | Tests | 25 unit, 13 database, 8 browser | Built |

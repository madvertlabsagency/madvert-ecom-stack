# Madvert Growth — feature checklist

Legend: **Built** (works, tested) · **Built, needs credentials** (code done, no live account yet) · **Demo data only**
(page and tables work; live data needs an integration) · **Not built**.

| Area | Feature | Status |
|---|---|---|
| Command Center | Overview: spend, revenue, MER, delivered ROAS, contribution, deltas, chart, channels, freshness | Built |
| | Daily briefing, growth health score | Built |
| | Alerts (27 rules, dedupe, auto-resolve, acknowledge/resolve) | Built |
| Advertising | Meta read-only sync (campaign + ad level, 30-min schedule) | Built, needs credentials |
| | Google Ads / TikTok via CSV | Built |
| | Google Ads / TikTok API | Not built (needs credentials) |
| | Campaign intelligence: classification, break-even, recommendations with evidence | Built |
| | Budget & approvals: proposals, exposure, caps, emergency stop, person-only decisions | Built |
| | Live writes to ad platforms | Not built (off by design) |
| | Scaling simulator (3 scenarios, stock and cash) and scaling readiness | Built |
| | Attribution overview, CSV order attribution | Built |
| | Automatic UTM capture from Shopify orders | Not built (Track change) |
| Creative | Library, versions, hooks/angles, ad linking | Built |
| | Compliance review (8 items, required for approval) | Built |
| | Creative insights by hook/angle/format/creator | Built |
| | Fatigue monitor (statistical) | Built |
| | Briefs + UGC scripts (deterministic templates), production board and calendar | Built |
| | AI-written briefs | Built (via assistant, suggestions only, needs key) |
| | Testing lab (experiments, z-test, learnings) | Built |
| Website | Funnel | Demo data only (needs GA4) |
| | Page speed | Demo data only |
| | CRO backlog, priority score, developer ticket | Built |
| | Tracking health checklist (evidence required), UTM builder with PII guard | Built |
| Organic / channels | SEO (Search Console) | Demo data only |
| | Email performance | Demo data only (needs provider) |
| | Influencer deals and ROI | Demo data only (no entry form yet) |
| | Content calendar | Built |
| Strategy | Plans (annual → campaign), launch planner with readiness gates (Supply stock) | Built |
| | Research (hypotheses → validated), competitor references (manual, no scraping) | Built |
| | Knowledge base (upload .md/.txt, dedupe, versions, search) | Built |
| | Market expansion | Partial: market field on plans/accounts, UAE test campaign in demo; no dedicated page |
| Intelligence | Director, Media Buyer, Creative Strategist, CRO modes | Built (rules without key; AI needs key) |
| Reports | Daily, weekly, monthly, campaigns, creatives, experiments, alerts → PDF, Excel, CSV, print | Built |
| | Google Sheets "Marketing Master" mirror | Built, needs credentials |
| Platform | ERP shell, `/growth` alias, brand switcher, roles and marketing grants | Built |
| | Demo workspace (90+ days, 7 campaigns, 22 creatives, six scenarios), reset | Built |

## Tests
- Unit: `tests/unit/growth-metrics.test.ts` (37)
- Database: `tests/db/growth.test.ts` (17): seed scenarios, ROAS separation and no double count, reset guard,
  RLS isolation, capabilities, rules fallback, budget cap / emergency stop / person-only approval, compliance,
  launch gating, knowledge dedupe, alert dedupe, Sheets dedupe, CSV idempotency, Meta verify/sync/rate limit,
  attribution import, UTM PII guard.
- Browser: `tests/e2e/growth.spec.ts` (5).

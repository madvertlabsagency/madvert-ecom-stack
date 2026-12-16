# Madvert Research — feature checklist

Legend: **Tested** = built and covered by automated tests · **Built** = works, checked in the browser, no dedicated test ·
**Pending credentials** = code path exists, needs keys or approvals · **Not built** · **Unavailable** = the platform offers no
suitable access.

| # | Feature (spec section) | State | Notes |
|---|---|---|---|
| 1 | `/research` in the ERP shell, nav, quick actions, branding | Tested (e2e) | ErpShell module `research` |
| 2 | Command center: KPIs, opportunity radar, top opportunities, attention list, latest changes | Tested (e2e) | |
| 3 | Product opportunities: fields, codes, origins, SKU link to Profit/Supply | Tested (db, e2e) | |
| 4 | Duplicate detection (exact and similar names; competitor domains) | Tested (db, e2e) | |
| 5 | Deterministic configurable scoring, verdicts, coverage, risk gates, history | Tested (unit, db) | |
| 6 | Score explanation (rules, not AI) | Tested (unit, e2e) | |
| 7 | Scorecards side by side | Built | |
| 8 | Validation stages with gates, kanban, history, reject/reopen | Tested (db, e2e) | |
| 9 | Validation questions (15) | Built | |
| 10 | Financial feasibility, three scenarios, labelled prefills from Profit/Growth | Tested (unit, db) | |
| 11 | Validation report on screen, PDF, Excel, CSV | Tested (e2e) | |
| 12 | Evidence repository with versions, reliability labels | Tested (db) | |
| 13 | Scientific/compliance repository, human review, compliance sign-off | Tested (db) | |
| 14 | Competitor database, profiles, watchlist | Tested (db) | |
| 15 | Competitor products, price/discount/offer/availability history, launches | Tested (db, e2e) | |
| 16 | Price & offer monitor page | Tested (e2e) | |
| 17 | Public homepage monitor (robots.txt) | Tested (db) | Schedule off by default |
| 18 | Product-page price collector | Not built | Prices are recorded by people |
| 19 | Advertisement research, patterns, ROAS-claim refusal | Tested (db) | Manual entry |
| 20 | Ad pattern → Growth brief for original creative | Tested (db) | |
| 21 | Review mining: CSV import, masking, dedupe, themes (EN/UR/Roman Urdu), sentiment | Tested (unit, db, e2e) | Keyword rules |
| 22 | Internal vs competitor vs market separation, small-sample caveat | Tested (unit, e2e) | |
| 23 | EE improvement intelligence → Supply investigation handoff | Tested (db) | |
| 24 | Customer avatars (hypothesis → validated), sensitive-trait block, → Growth | Tested (db) | |
| 25 | Market profiles and market-entry comparison | Built | |
| 26 | Supplier discovery flow and transfer to Supply (no competing record) | Tested (db) | |
| 27 | Development pipeline: board, table, timeline, checklist gates, launch package | Built (db for gates) | |
| 28 | Handoffs outbox (`research.handoffs.v1`) and answers | Tested (db) | Shown in Research only |
| 29 | Alerts (12 rules), dedupe, auto-resolve | Tested (db) | |
| 30 | Schedules worker (alerts, watchlist snapshots) | Tested (unit) | Daily cron |
| 31 | Competitor digest, portfolio review schedules | Not built | Worker records "not built" |
| 32 | Research tasks: briefs, budgets, cancel, step limit, cost tracking | Tested (db, e2e) | |
| 33 | Agent execution via Anthropic API | Pending credentials | Tested with a stub model |
| 34 | Agent execution via Claude Managed Agents | Not built | |
| 35 | Conversational research assistant (EN / Urdu / Roman Urdu) | Not built | |
| 36 | Knowledge base retrieval | Not built | Evidence search is available |
| 37 | Source registry with real availability | Built | Checked 2026-12-15 |
| 38 | Google Keyword Planner, YouTube adapters | Pending credentials | No adapter written |
| 39 | Google Trends API | Pending approval | Alpha, early access only |
| 40 | Google Custom Search | Unavailable | Closed to new customers, ends 2027-01-01 |
| 41 | Meta Ad Library (commercial ads outside EU), TikTok Creative Center, Google Shopping, Daraz, Alibaba listings | Unavailable | Manual research |
| 42 | Reports & export center (12 reports, PDF/Excel/CSV), audited | Tested (e2e) | |
| 43 | Google Sheets "Research Master" workbook | Not built | Use Excel exports |
| 44 | Permissions, tenant isolation, no direct writes | Tested (db) | |
| 45 | Fictional demo data isolated to demo brands; reset | Tested (db, e2e) | |
| 46 | Settings: profile, weights, AI, provider, limits, schedules, roles | Built | |

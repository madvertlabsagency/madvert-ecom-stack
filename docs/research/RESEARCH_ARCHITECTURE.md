# Madvert Research — architecture

**Discover. Validate. Differentiate.** The fifth department of the Madvert ERP, at `/research`. One app, one login, one
database: Research reuses `core` brands, organizations, profiles, audit, the ERP shell and the export renderer.

## Layout

| Layer | Where |
|---|---|
| Schema, RLS, capabilities, fictional-data guard | `supabase/migrations/20261215000200_research.sql` (`research` schema) |
| Access | `src/modules/research/access.ts` (`researchAction`), `context.ts` (`requireResearch`, `read`) |
| Scoring and feasibility (pure) | `scoring.ts`, `feasibility.ts` |
| Text rules: duplicates, PII masking, themes, claim flags | `text.ts` |
| Write operations (Zod-validated) | `operations.ts` |
| Alerts and schedules | `alerts.ts` |
| Research agents (bounded, resumable) | `agents.ts` |
| Public-page monitor (robots.txt respected) | `monitor.ts` |
| Source registry (real availability) | `sources.ts` |
| Reports (ReportDoc → PDF/XLSX/CSV) | `reports.ts`, `/research/export` |
| Fictional demo data | `demo.ts` |
| Pages | `src/app/research/**` (ErpShell module `research`) |
| Worker | `/api/cron/research` (daily in `vercel.json`) |

## Permissions

`research.can(brand, cap)` (SECURITY DEFINER) decides. Brand owners/admins have everything. Grants in
`research.role_grants`:

| Role | read | operate | approve | compliance | finance | configure |
|---|---|---|---|---|---|---|
| research_manager | ✓ | ✓ | ✓ | | ✓ | |
| researcher | ✓ | ✓ | | | | |
| compliance_reviewer | ✓ | | | ✓ | | |
| analyst | ✓ | | | | | |

Other brand members (e.g. viewers) get `read`. Tables have read policies only; every write runs through
`researchAction`, which checks the capability with the user's own claims and then does the work in one transaction.
Cross-department steps add a check in that department (`{ supply: 'procure' }`, `{ growth: 'operate' }`).

## Ownership

Research owns opportunities, competitors, observations, ads, reviews, avatars, markets, supplier candidates, evidence,
development projects, tasks and alerts. It reads Profit costs, Supply items and Growth unit-economics settings as
labelled prefills. It creates records elsewhere only via `createSupplier` (Supply), `createBrief`/`createResearch`
(Growth) or `research.handoffs`. See docs/erp/DATA_OWNERSHIP.md and INTEGRATION_CONTRACTS.md.

## Parallel development with Madvert Engage

- Branch `feature/madvert-research`, stacked on Growth (PR 4). Engage is built on `feature/madvert-engage`.
- Migration id `20261215000200_research.sql`; it touches only the `research` schema, so it does not conflict with Engage.
- Shared files changed by one line each: `src/components/erp/modules.ts` (research entry → `/research`, live),
  `docs/erp/MODULE_REGISTRY.md` (research row), `vercel.json` (one cron entry), `.env.example` (`RESEARCH_AI_MODEL`),
  plus appended sections in CLAUDE.md, DATA_OWNERSHIP.md, INTEGRATION_CONTRACTS.md and PROJECT_STATUS.md.
- Not changed: the global shell, sidebar, auth, notifications, integration center and AI gateway. Two shared changes are
  proposed, not made: (1) show `research.handoffs` in Supply's and Marketing's own screens; (2) a shared notification
  center that Research alerts can publish to.

## Money and numbers

Money is integer minor units; rates are basis points. Feasibility is per placed order with a tax-inclusive price (see
PRODUCT_VALIDATION.md). Forecast-like figures are always labelled estimates.

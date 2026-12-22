# Madvert Track

Multi-brand shipment tracking and logistics control for Shopify brands. Earthly Elementals is the first brand.

- **Staff admin** (this Next.js app, private): shipments, exceptions, couriers, COD reconciliation, notifications,
  automations, analytics, integrations, team, audit, health.
- **Customer tracking** lives on the brand's own Shopify storefront (for Earthly Elementals:
  `https://earthlyelementals.pk/tracking` → `/pages/tracking`, built in the `earthlyelementalstheme` repo). The
  storefront calls this app only through the signed Shopify App Proxy (`/apps/track/*` → `/api/proxy/*`).
  No separate customer site, subdomain or theme; no Madvert branding shown to customers.
- **No AI in Madvert Track.** Madvert Profit (below) uses the Anthropic API only for optional receipt reading, off
  unless a key and a per-brand budget are set.
- **Madvert Profit** (`/profit`, same app, same login): founder-friendly finance on a double-entry ledger. Sales,
  expenses, suppliers, product costs and profitability, returns, P&L, balance sheet, cash flow, PDF/Excel/CSV exports,
  receipt inbox, Google Sheets sync. See [docs/profit/README.md](docs/profit/README.md).
- **Madvert Supply** (`/supply`, same app): inventory by warehouse/bucket/lot on an immutable stock ledger, suppliers,
  purchase orders, dispatch and receiving, quality control, transfers, counts, damage and expiry, BOMs and production,
  forecasting, replenishment and a what-if simulator, finance requests to Profit. See [docs/supply/README.md](docs/supply/README.md).
- **Madvert ERP shell**: one login and brand selector across departments, executive dashboard at `/dashboard`, unified
  aliases (`/finance`, `/logistics`, `/inventory`, …). See [docs/erp/ERP_MASTER_ARCHITECTURE.md](docs/erp/ERP_MASTER_ARCHITECTURE.md).

Stack: Next.js 16 (App Router) · TypeScript · Tailwind v4 · shadcn-style UI · Supabase (Postgres, Auth, RLS, Storage)
· Postgres-backed durable job queue · Vercel · Supabase Cron · Shopify GraphQL Admin API 2026-10 · Zod · Recharts ·
Resend · WhatsApp Cloud API · Vitest · Playwright.

## Two ways to run
- **Lean** (`MT_MODE=lean`, Vercel only): the storefront tracking page reads orders live from Shopify. No database,
  no admin. Setup: [docs/LEAN_SETUP.md](docs/LEAN_SETUP.md). This is what Earthly Elementals goes live with first.
- **Full** (Supabase + Vercel): adds the admin dashboard, automations, notifications and COD. Setup: docs/DEPLOYMENT.md.

## Quick start (local)
```bash
npm install
npm run test            # unit tests (no database)
npm run test:db         # starts a local Postgres 16 with a Supabase compatibility shim, applies migrations, runs DB tests
npm run test:e2e:lean   # lean mode in a browser against the real theme files
npm run test:e2e        # production build + browser tests against the real theme files (THEME_DIR=../earthlyelementalstheme)
cp .env.example .env.local && npm run dev
```

## Docs
| Doc | What's in it |
|---|---|
| [FEATURE_CHECKLIST.md](FEATURE_CHECKLIST.md) | Every requirement from both briefs with its real status |
| [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) | What works today, what waits on credentials or docs |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data flow, request paths |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | Tables, RLS model, statuses |
| [docs/SHOPIFY_SETUP.md](docs/SHOPIFY_SETUP.md) | Dev Dashboard app, scopes, webhooks, App Proxy, /tracking redirect |
| [docs/COURIER_INTEGRATION.md](docs/COURIER_INTEGRATION.md) | Adapter registry, generic webhook format, what each courier needs |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Supabase + Vercel + theme rollout, step by step |
| [docs/AUTOMATIONS.md](docs/AUTOMATIONS.md) | The 12 rules, jobs, cron, emergency stop |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, secrets, tokens, RLS, rate limits |
| [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) | Every HTTP route |
| [docs/ANALYTICS.md](docs/ANALYTICS.md) | Metric definitions |
| [docs/PRODUCTION_READINESS.md](docs/PRODUCTION_READINESS.md) | Go-live checklist |
| [docs/profit/](docs/profit/README.md) | Madvert Profit: architecture, accounting policies, calculations, setup guides, feature checklist |
| [docs/supply/](docs/supply/README.md) | Madvert Supply: rules, calculations, workflows, honest feature checklist |
| [docs/erp/](docs/erp/ERP_MASTER_ARCHITECTURE.md) | Madvert ERP: module registry, data ownership, contracts, migration plan, status |
| [CLAUDE.md](CLAUDE.md) | Rules for anyone (human or AI) changing this code |

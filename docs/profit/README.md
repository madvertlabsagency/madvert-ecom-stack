# Madvert Profit

**Financial Intelligence for Modern eCommerce. A product by Madvert Labs.**

Madvert Profit is the finance side of the Madvert stack: a founder-friendly money app (Money In, Money Out, Money
Available, Money We Owe, Money Owed to Us, Today's Profit) on top of a real double-entry ledger. It lives in this
Next.js app under `/profit`, shares login, organizations, brands, roles and audit with Madvert Track, and keeps its
own data in the `profit` schema.

Start here:

| Doc | What it covers |
| --- | --- |
| [ARCHITECTURE](ARCHITECTURE.md) | Modules, request flow, how it sits next to Madvert Track |
| [DATABASE_SCHEMA](DATABASE_SCHEMA.md) | Tables, constraints, triggers, RLS |
| [ACCOUNTING_POLICIES](ACCOUNTING_POLICIES.md) | What gets recorded where, and why |
| [FINANCIAL_CALCULATIONS](FINANCIAL_CALCULATIONS.md) | Every dashboard and report number, with a worked example |
| [DATA_OWNERSHIP](DATA_OWNERSHIP.md) | Source of truth for each kind of data; Finance OS |
| [INTEGRATION_CONTRACTS](INTEGRATION_CONTRACTS.md) | Rules every connector follows |
| [SHOPIFY_SETUP](SHOPIFY_SETUP.md), [MADVERT_TRACK_INTEGRATION](MADVERT_TRACK_INTEGRATION.md), [META_APP_SETUP](META_APP_SETUP.md), [META_MCP_SETUP](META_MCP_SETUP.md), [GOOGLE_SHEETS_SETUP](GOOGLE_SHEETS_SETUP.md), [EMAIL_MARKETING_SETUP](EMAIL_MARKETING_SETUP.md), [AI_ACCOUNTANT_SETUP](AI_ACCOUNTANT_SETUP.md) | Connector setup |
| [AUTOMATIONS](AUTOMATIONS.md) | Scheduled and event jobs |
| [SECURITY](SECURITY.md) | Roles, RLS, secrets, AI safety |
| [DEPLOYMENT](DEPLOYMENT.md) | Supabase + Vercel steps |
| [FEATURE_CHECKLIST](FEATURE_CHECKLIST.md) | Every feature in the brief with its honest status |
| [PROJECT_STATUS](PROJECT_STATUS.md) | What is done, what is next, what is blocked |

## Run it locally

```bash
npm install
bash scripts/local-db.sh          # Postgres 16 on 127.0.0.1:54329 with every migration applied
npm test                          # unit tests (money maths, posting templates)
npx vitest run tests/db           # ledger, statements, RLS, Sheets sync against the real database
npm run test:e2e                  # browser: Track + Profit demo flows (THEME_DIR must hold the theme with the tracking page)
npm run dev                       # then open /profit
```

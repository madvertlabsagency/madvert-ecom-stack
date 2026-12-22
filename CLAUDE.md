# Working on Madvert Track

Read docs/ARCHITECTURE.md and docs/SECURITY.md first. Non-negotiable rules:

1. **Never fabricate.** No invented courier endpoints, response fields, tracking events, ETAs, settlement data or
   "successful" connections. A provider adapter is built only from official documentation supplied by the courier.
   Until then it stays `awaiting_documentation` in `track.courier_providers`.
2. **Secrets stay server-side.** Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` may reach a browser.
   Nothing secret in the theme repo (Liquid, JS, assets). Integration secrets are AES-256-GCM encrypted in
   `core.integration_secrets`, which staff roles cannot read.
3. **Data access**: staff requests use `asUser()` (RLS applies) or `staffAction()` (permission checked with the user's
   claims, then system role for engine work). `asSystem()` is for webhooks, jobs and the App Proxy only.
   Under RLS, don't `INSERT ... RETURNING` into a table whose SELECT policy depends on the new row (see createBrand).
4. **Customer data**: the public view is an allow-list (`src/modules/track/public.ts`). No address, phone, email,
   payment details, internal notes or raw courier payloads. Lookups need order number **and** email/full phone,
   or an opaque token. Tokens live in the URL fragment and are stored hashed + encrypted.
5. **Webhooks**: verify on the raw body → persist (deduplicated) → enqueue → 200. Processing is idempotent.
6. **Status changes** go through `recordEvent()` → `decide()`; never write `current_status` directly
   (corrections use `isCorrection` and are audited).
7. **External messaging** is off per brand (`messaging_enabled=false`) until credentials, consent, approved templates
   and a live test send are verified. Shopify's own emails are not duplicated.
8. **Theme work**: never push to the live theme. Use a feature branch and an unpublished theme; merging the theme
   repo's `main` deploys to the live store.
9. Tests: `npm test`, `npm run test:db`, `npm run test:e2e`. Add a test with every behaviour change.
10. Commit no credentials. `.env*` files other than `.env.example` are ignored.

## Madvert Profit (`/profit`, `profit` schema, `src/modules/profit`)

Read docs/profit/ARCHITECTURE.md and ACCOUNTING_POLICIES.md first.

11. **Money is integer minor units** (`bigint`; `money.ts`). Never use floats for amounts or rates; parse from strings.
12. **The ledger is written only by `ledger.ts`** via posting templates in `templates.ts`. Entries must balance (the
    database rejects them otherwise), are immutable, and respect `books_locked_through`. Fix mistakes with
    `voidTransaction` (a reversal), never by editing journal rows.
13. **Never assume a missing product cost is zero**: mark the sale `cost_status='missing'` and reports provisional.
14. **Finance pages** use `requireFinance()`; writes go through server actions with `staffAction(..., 'finance')`.
15. **AI output is a suggestion**: schema-validated, reviewed by a person, never posted automatically.
16. **Google Sheets is a mirror**: queue rows in the same transaction (`enqueueSheetRow`); never read the sheet back into the books.
17. Fixture with hand-checked figures: `tests/db/profit.test.ts` (explained in FINANCIAL_CALCULATIONS.md). Keep it passing.

## Madvert Supply (`/supply`, `supply` schema, `src/modules/supply`) and the ERP shell

Read docs/supply/ARCHITECTURE.md, INVENTORY_RULES.md and docs/erp/DATA_OWNERSHIP.md first.

18. **Stock changes only through `stock.ts`** (`openOp` + `move`/`shift`). `supply.movements` is immutable; never update
    `supply.balances` directly. Quantities are exact decimals (`qty.ts`), never floats; forecasts may use floats.
19. **Writes go through `supplyAction(userId, brandId, cap, fn, warehouseId?)`** with the right capability. Supply tables have
    no write policies on purpose.
20. **Supply never writes `profit.*`.** Money effects go through `supply.finance_requests` and Profit's own functions
    (`recordBill`, `recordInventoryAdjustment`, `createParty`). Never mark a supplier paid from Supply.
21. **Only a person releases stock from quality hold** (`decideInspection` requires a user). No AI or automation may approve
    QC, release a batch, approve a PO or pay a supplier.
22. **Demo data lives only in a brand flagged `is_demo`**; reset refuses other brands. Never invent certifications, lab
    results or expiry dates for real brands.
23. **New departments use `ErpShell`** and register in `src/components/erp/modules.ts` and docs/erp/MODULE_REGISTRY.md.
    ERP aliases are temporary redirects in next.config.ts; don't break existing routes.
24. Supply tests: `tests/unit/supply-math.test.ts`, `tests/db/supply.test.ts`, `tests/e2e/supply.spec.ts`.

## Madvert Growth (`/marketing`, `growth` schema, `src/modules/growth`)

Read docs/marketing/MARKETING_ARCHITECTURE.md, MARKETING_METRICS.md and ATTRIBUTION_RULES.md first.

25. **Never mix the ROAS views.** Platform ROAS, MER, delivered ROAS, contribution after ads and cash stay separate.
    Shopify/Track is the source of truth for orders; Profit's ad invoices are reconciliation only (never added to spend).
26. **Growth never writes `track.*`, `profit.*` or `supply.*`**; it reads them through `commerce.ts`. Writes go through
    `growthAction(userId, brandId, cap, fn)`; growth tables have no write policies. Money is shown only with `finance`.
27. **No automatic spend, publishing or storefront change.** Ad-platform changes are proposals approved by a person,
    capped by `max_daily_budget_minor`, blocked by the emergency stop. `live_writes_enabled` stays false.
28. **An ad account is `connected` only after an authenticated API call succeeds.** Adapters are read-only and built
    from official docs; tokens stay encrypted in `core.integration_secrets` and travel only in headers.
29. **Compliance**: no medical, therapeutic or guaranteed claims and no invented testimonials (Earthly Elementals).
    Creative approval needs every compliance item. No personal data in UTMs, URLs or ad names (`containsPii`).
30. **AI is optional and read-only**: typed tools over the engine, never invents metrics, falls back to rules.
31. Growth tests: `tests/unit/growth-metrics.test.ts`, `tests/db/growth.test.ts`, `tests/e2e/growth.spec.ts`.

## Madvert Engage (`/customers`, `engage` schema, `src/modules/engage`)

Read docs/engage/ENGAGE_ARCHITECTURE.md, CUSTOMER_DATA_OWNERSHIP.md and CONSENT_AND_MESSAGING.md first.

32. **Engage owns customers, not orders.** Orders stay in Track and are linked (`engage.order_links`), read through
    `commerce.ts`. Engage never writes `track.*`, `profit.*`, `supply.*` or `growth.*`.
33. **Writes go through `engageAction(userId, brandId, cap, fn)`**; engage tables have no write policies. Contact details
    need the `contact` capability and viewing them is audited.
34. **Identity uses deterministic keys only** (Shopify id, email hash, phone hash); never names. Conflicts become merge
    candidates for a person; never merge automatically.
35. **Consent**: append-only ledger with evidence; suppression always wins; marketing audiences only include `granted`.
    `messaging_enabled` stays false until a provider, templates and a live test are verified.
36. **Support**: safety/health/legal/fraud wording escalates; no medical advice or safety reassurance; refunds and
    replacements are person-approved decisions, money is booked in Profit. No health information stored or inferred.
37. **Exports and lists are pseudonymous**: no email, phone or address. Demo data only in `is_demo` brands.
38. Engage tests: `tests/unit/engage-metrics.test.ts`, `tests/db/engage.test.ts`, `tests/e2e/engage.spec.ts`.

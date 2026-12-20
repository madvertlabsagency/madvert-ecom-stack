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

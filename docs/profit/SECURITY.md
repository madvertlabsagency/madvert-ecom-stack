# Security (Madvert Profit)

Builds on the platform rules in `docs/SECURITY.md`.

- **Who sees finance:** owner, admin and finance roles only (`core.can_brand(brand, 'finance')`). Operations,
  support and viewer roles cannot read any `profit` table; tested in `tests/db/profit.test.ts`.
- **Brand isolation:** every table has `brand_id` and RLS; posting checks that all accounts, parties and products
  belong to the brand; a journal entry cannot mix brands (database trigger).
- **Writes** only through server actions using `staffAction(..., 'finance')`, with Zod validation and an audit log row.
- **Ledger integrity:** balanced entries, immutable journal, closed periods, one reversal per entry: enforced in
  the database, not only in code.
- **Secrets** (Anthropic key, Google service account) are server environment variables. Nothing secret reaches the
  browser; only the Supabase URL and anon key are public.
- **Files:** private bucket, type and size limits, SHA-256 duplicate check, 60-second signed URLs after a permission check.
- **Exports** (PDF, Excel, CSV) are audited; CSV cells starting with `= + - @` are escaped against formula injection.
- **AI:** documents are untrusted input; schema-constrained output; human review before posting; per-brand budget.

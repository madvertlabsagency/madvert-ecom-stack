#!/usr/bin/env bash
# End-to-end run: fresh local database, production build pointed at the e2e stand-ins, then Playwright.
# NEXT_PUBLIC_* values are inlined at build time, so the build must see the e2e values.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/local-db.sh >/dev/null 2>&1
export DATABASE_URL="${DATABASE_URL:-postgres://postgres@127.0.0.1:54329/madvert}"
export MT_ENCRYPTION_KEY="k8Jm0g2m7x3nq4N2nWlq3m1Vv7r0bq3xY5c6d7e8f9A="
export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:3200"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="e2e-anon-key"
npx next build >/dev/null
npx playwright test --trace off "$@"

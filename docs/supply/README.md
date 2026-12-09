# Madvert Supply

The supply chain department of Madvert ERP: inventory by warehouse, bucket and lot; suppliers and purchase orders;
dispatch, receiving and quality control; transfers, counts, damage and expiry; BOMs and production; forecasting,
replenishment and a what-if simulator; finance requests to Madvert Profit; reports and exports.

It runs inside the existing app (`/supply`, `supply` schema, `src/modules/supply`) and reuses the shared login,
brands, roles, audit log and Madvert Profit's books. It is not a separate product.

## Start
1. Apply migrations (`supabase/migrations/20261210000100_supply.sql`). Locally: `bash scripts/local-db.sh`.
2. Sign in, choose a brand, open **Supply → Setup** and press **Set up Supply** (owner/admin).
3. Or press **Create the demo workspace** to get a separate demo brand, "Earthly Elementals — Supply Demo".

## The demo workspace
Jahangeer Bhai is a real supplier of Earthly Elementals; **every quantity, price, date, lead time and other detail in
the demo is fictional sample data**. The demo is its own brand flagged `is_demo`: it can be reset from Settings, is never
connected to Shopify and never posts to another brand's books. Reset is refused in non-demo brands (database-tested).

## Docs
ARCHITECTURE · DATABASE_SCHEMA · INVENTORY_RULES · SUPPLY_CHAIN_CALCULATIONS · PROCUREMENT_WORKFLOWS ·
MANUFACTURING_WORKFLOWS · WAREHOUSE_MANAGEMENT · QUALITY_CONTROL · MADVERT_PROFIT_INTEGRATION ·
MADVERT_TRACK_INTEGRATION · SHOPIFY_SETUP · AI_SUPPLY_MANAGER_SETUP · GOOGLE_SHEETS_SETUP · SECURITY · DEPLOYMENT ·
**FEATURE_CHECKLIST** (what is built and what is not). ERP-wide docs are in `docs/erp/`.

## Tests
`npm test` (math: quantities, units, BOM, forecasting, ROP, projection), `npm run test:db` (`tests/db/supply.test.ts`:
ledger, POs, QC, transfers, damage, production, races, RLS, demo), `npm run test:e2e` (`tests/e2e/supply.spec.ts`).

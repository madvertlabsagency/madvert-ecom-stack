# Deploying Supply

1. Apply `supabase/migrations/20261210000100_supply.sql` (additive: new schema only). Profit's migrations from PR 2
   must already be applied (Supply references `profit.products` and `profit.parties`).
2. Deploy the app (no new environment variables).
3. Open `/supply/setup` in each brand that should use Supply and press **Set up Supply**. Nothing is enabled
   automatically and no live data is imported.
4. Enter opening stock (or run a count) per warehouse.
5. Optional: create the demo workspace to train staff. It is a separate brand you can delete later.

Rollback: redeploy the previous build. The `supply` schema can stay; nothing else depends on it.

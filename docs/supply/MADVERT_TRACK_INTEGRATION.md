# Madvert Track integration

**Status: not built.** Nothing flows between Track and Supply today, and Track's code and routes are unchanged.

Planned (see docs/erp/INTEGRATION_CONTRACTS.md):
- Returned parcels (RTO) received at a warehouse → a Supply return into `quality_hold` for inspection.
- Order fulfilment → stock deduction from the fulfilling warehouse, once Shopify sync exists.

Separation that stays: customer shipments, couriers and COD live in Track (Logistics); supplier shipments live in
Supply (`/supply/shipments`). The executive dashboard reads both.

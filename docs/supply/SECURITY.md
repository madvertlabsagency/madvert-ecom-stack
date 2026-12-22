# Supply security

- **RLS** on every `supply` table: SELECT only when `supply.can(brand_id,'read')`. No write policies.
- **Writes** only through server actions → `supplyAction`, which checks the capability with the user's claims
  (optionally per warehouse) before engine work. Every write is audited.
- **Capabilities**: read, operate, procure, produce, quality, approve, configure, finance.
  Owner/admin: all. Operations: operate, procure, produce. Finance: finance. Everyone in the brand: read.
  Extra grants (`supply.role_grants`): procurement_manager, warehouse_manager, warehouse_operator,
  production_manager, quality_controller, finance_reviewer, analyst (read only); optionally limited to warehouses.
- **Separation of duties**: approving POs (approve), QC decisions (quality) and sending to Profit (finance) are
  separate capabilities.
- **Immutable ledger**: movements cannot be updated or deleted (trigger). Only the demo reset bypasses it, and only
  inside a demo brand.
- **No secrets** are added by Supply; no new `NEXT_PUBLIC_*` variables.
- Database tests cover cross-brand isolation, role limits, the reservation race and demo-only reset.

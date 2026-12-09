# AI Supply Manager

**Status: not built.** Supply works fully without AI: forecasts, reorder points, recommendations and the simulator are
deterministic formulas (SUPPLY_CHAIN_CALCULATIONS.md).

`supply.settings` has `ai_enabled` (default false) and `ai_monthly_budget_cents`. When built it must follow the
same rules as Profit's AI accountant: schema-validated suggestions, reviewed by a person, never posting, approving POs,
paying suppliers or releasing batches. API keys would be stored encrypted in `core.integration_secrets`.

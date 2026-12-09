# Supply feature checklist

✅ built and tested · 🟡 partial · ❌ not built. "Tested" = unit, database or browser test in this repo.

| Feature | Status | Notes |
|---|---|---|
| Items, units, pack units, Profit product link | ✅ | |
| Warehouses (active/planned), locations | ✅ | |
| Immutable stock ledger, buckets, lots, reconciliation | ✅ | db tests |
| Manual stock with reason codes, reservations | ✅ | race tested |
| Suppliers with Profit party link, supplier items/prices | ✅ | |
| Purchase orders: lifecycle, approval threshold, PDF | ✅ | |
| Supplier dispatch, in-transit tracking, partial receipt | ✅ | browser tested |
| GRN with landed cost (transport allocation) | ✅ | |
| Quality control (approve/partial/reject/testing) | ✅ | browser tested |
| Damage, write-off, expiry view | ✅ | |
| Transfers (FEFO, in transit, damaged/missing) | ✅ | |
| Stock counts with moved-stock recount rule | ✅ | |
| BOMs (manufacture, kit), capacity + limiting component | ✅ | |
| Production orders, batch costing, genealogy, QC release | ✅ | |
| Forecasting, safety stock, ROP, recommendations, projection | ✅ | unit tests |
| What-if simulator | ✅ | browser tested |
| ABC, EOQ | 🟡 | functions and unit tests only; not shown in the UI yet |
| Finance requests to Profit (bill, write-off, production cost) | ✅ | db + browser tested |
| Reports: CSV / Excel / PDF | ✅ | browser tested |
| Command center, calendar, alerts on dashboard | 🟡 | dashboard computes risks live; `alerts` table/engine not built |
| Role grants, warehouse-scoped permissions | ✅ | db tests |
| Demo workspace + reset (demo-only) | ✅ | |
| RFQ / quotation comparison | ❌ | tables only |
| Shopify inventory sync | ❌ | |
| Track RTO intake | ❌ | |
| AI Supply Manager | ❌ | system works without it |
| Google Sheets mirror for Supply | ❌ | |
| Barcode / QR scanning and labels | ❌ | |
| International landed cost (duties, clearing, FX) | ❌ | transport allocation only |
| Notifications (email/WhatsApp) | ❌ | |
| Multi-level MRP, work centres | ❌ | one-level BOMs |

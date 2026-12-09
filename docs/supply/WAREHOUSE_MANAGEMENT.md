# Warehouse management

- **Warehouses**: code, country/city, kind, status `active` / `planned` / `inactive`, `fulfillment_enabled`. A planned
  warehouse (demo: UAE-DXB) can hold plans but cannot be fulfilment-enabled.
- **Locations**: optional bins/shelves per warehouse.
- **Manual stock**: add stock with a reason code; reserve and ship reserved stock.
- **Transfers**: draft → approved → dispatched (stock leaves source `available` FEFO, appears in destination
  `in_transit`) → received/partially received. On receipt, damaged or missing quantities go to `damaged` with a damage
  record.
- **Stock counts**: start (snapshot), enter counted quantities, approve. Lines whose stock moved during the count must
  be recounted; variances need a reason and post `count_variance` movements.
- **Damage & expiry**: report → approve (write-off + finance request) or reject (stock returns to available).
  The expiry page lists lots by expiry against alert thresholds (default 180/90/60/30 days).
- **Warehouse-scoped access**: role grants can be limited to specific warehouses.

Not built: barcode/QR scanning and label printing, bin-level putaway rules, cycle-count scheduling.

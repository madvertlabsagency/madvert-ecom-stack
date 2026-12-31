# Inventory rules

1. **Stock changes only through movements** written by `stock.ts`. No page or action updates `balances` directly.
2. **No negative stock** in any bucket; the database rejects it, so two people cannot reserve the same last unit.
3. **Mutually exclusive pipeline states** for supplier goods: not yet dispatched, in transit, received. Received goods
   are in exactly one of quality hold, available (accepted) or damaged (rejected). Nothing is counted twice.
4. **Usable stock** = `available`. Reserved, quality hold, damaged, WIP and in-transit are shown separately and are not
   usable for new orders.
5. **Lots**: items that track expiry need an expiry date on receipt. Picking for transfers and production uses
   first-expiry-first-out (`pickFefo`, rows locked `FOR UPDATE`).
6. **Manual adjustments** need a reason code (opening, found, correction, count_variance, sample_use, lab_test,
   supplier_bonus, other) and are audited.
7. **Counts**: a count snapshots expected quantities; if stock moved during the count, that line must be recounted before
   approval; variances need a reason; approval posts `count_variance` movements.
8. **Damage**: reporting moves stock to `damaged`; approval writes it off and creates a `write_off` finance request.
9. **Corrections never edit history**: the movement table is immutable. Fix mistakes with a correcting movement.
10. **Units**: every item has a base unit (g, ml, pc). Purchase units (kg, l, carton, bundle) convert by fixed factors;
    pack units are defined per item in `item_units`.
11. **Demo data** only ever lives in a brand flagged `is_demo`.
12. **Shopify orders** (`orders.ts`): an order placed from `supply.settings.orders_from` on reserves its products (a bundle
    through its kit BOM), leaves stock when dispatched, and is released when cancelled or edited before that. Goods that
    come back after dispatch are inspected and added by a person. An order that cannot be handled (unknown product,
    bundle without contents, not enough stock) changes nothing, is shown on the Supply home page and is tried again.
13. **Lot cost** can be entered once for a lot that was added without one (item page). A recorded cost is never overwritten there.

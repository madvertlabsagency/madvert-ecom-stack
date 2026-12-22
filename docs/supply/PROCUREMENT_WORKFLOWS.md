# Procurement workflows

## Suppliers
Creating a supplier in Supply creates its financial identity in Madvert Profit (`createParty`) in the same transaction,
or links an existing Profit vendor (`linkProfitVendor`). Supply keeps the procurement profile: contact, terms, advance %,
lead times, MOQ, pack size and price history per item (`supplier_items`, `supplier_prices`).

## Purchase order lifecycle
```
draft → (submit) → approval_required → (approve) → approved → sent → confirmed → in_production → ready
                     └─ auto-approved when total ≤ po_approval_threshold (0 = always needs approval)
approved … ready → partially_dispatched / dispatched → partially_received / received → closed
any open state → cancelled; sent/confirmed/in_production/ready → disputed → confirmed or cancelled
```
- Approve needs the `approve` capability (owner/admin). Approval writes an **informational** `purchase_commitment` to
  the finance outbox. Nothing is paid.
- Dispatch/receipt statuses are computed from line quantities (`recomputeStatus`), never set by hand.
- PO PDF: `/supply/purchase-orders/<id>/pdf`.

## Dispatch (supplier ships)
`recordDispatch` records quantities per line, courier/AWB, expected arrival and inbound transport cost. Goods are now
**in transit**: counted on the shipment, not in any warehouse bucket.

## Receiving (GRN)
`receiveShipment` per line: received good, arrived damaged, missing/short, supplier batch, expiry (required for items
that track expiry), manufacturing date. It creates a lot with landed cost (transport allocated by dispatched value).
- Items that require QC → `quality_hold` + an inspection. The bill request is created when QC accepts.
- Other items → `available`, and a `goods_received` finance request is created now.
- Damaged/missing are recorded against the shipment; damaged goods go to the `damaged` bucket with a damage record.
- Lines left blank stay in transit (partial receipt).

## Not built yet
RFQ and quotation comparison screens (tables exist), supplier portal, automatic supplier scorecards beyond on-time
and quality counts shown on the supplier page, international landed cost (duties, clearing) beyond transport allocation.

# Madvert Track integration (contract v1, proposed)

Madvert Track owns couriers, shipments and COD. Madvert Profit never talks to couriers. Both run in the same app and
database, so the contract is a set of finance events that Track will write and Profit will post.

**Status:** contract defined here; not implemented on either side yet. No courier charges or settlements are posted
automatically today. Track itself keeps courier providers `awaiting_documentation` until each courier's official
API documentation is supplied, so no courier data is fabricated.

## Events (v1)

| Event | When | Profit posts |
| --- | --- | --- |
| `courier_charge` | Track has a verified courier charge for a shipment (from an invoice or settlement file) | Logistics expense, payable to the courier vendor |
| `rto_charge` | A verified return-to-origin charge | Logistics expense (RTO) |
| `cod_collected` | Courier reports cash collected for an order | Moves the sale's receivable to COD receivable from that courier |
| `cod_settled` | A courier settlement is verified against a bank deposit | Clears COD receivable into bank, minus charges deducted |
| `shipment_returned` | Parcel returned and inspected | A return draft for review (resalable or damaged), never auto-posted |

Each event carries: `contract_version` (1), `brand_id`, `event_id` (unique; used as `source_ref`), `occurred_on`
(date), `order_ref`, `courier_code`, `amount_minor`, `currency`, `evidence` (settlement or invoice reference).
Amounts are integers in minor units.

## Rules

- Only **verified** amounts are sent: no estimates, no projected ETAs.
- Profit stores `source_system='madvert_track'`, so replays are ignored.
- Anything ambiguous (amount mismatch, unknown order) becomes a review item, not a posting.

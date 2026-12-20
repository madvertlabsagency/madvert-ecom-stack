import type { Tx } from '@/core/db';
import { openException } from './events';

/**
 * COD status rules (never assume delivered = paid):
 *   awaiting_delivery  parcel not delivered yet
 *   pending            delivered, no settlement evidence yet, not past expected date
 *   overdue            delivered, no/partial settlement, past expected settlement date
 *   partially_settled  some evidence, outstanding > 0
 *   settled            outstanding = 0 and amounts agree (within 1 unit)
 *   discrepancy        settled more than expected net, or courier-reported COD differs from the order
 *   not_applicable     cancelled / returned parcels (nothing to collect)
 */
export async function recomputeCodStatus(tx: Tx, brandId: string, shipmentId: string): Promise<string | null> {
  const [r] = await tx`
    select c.*, s.current_status, s.delivered_at, coalesce(cc.cod_settlement_days, 7) as days
      from track.cod_settlements c join track.shipments s on s.id = c.shipment_id
      left join track.courier_connections cc on cc.id = s.courier_connection_id
     where c.shipment_id = ${shipmentId} and c.brand_id = ${brandId}`;
  if (!r) return null;
  const expectedDate = r.expected_settlement_date ?? (r.delivered_at ? new Date(new Date(r.delivered_at).getTime() + Number(r.days) * 86400000) : null);
  const settled = Number(r.settled_amount);
  const outstanding = Number(r.outstanding_amount);
  const disc = Number(r.discrepancy_amount);
  let status: string;
  if (['returned_to_origin', 'cancelled'].includes(r.current_status) && settled === 0) status = 'not_applicable';
  else if (r.current_status !== 'delivered' && settled === 0) status = 'awaiting_delivery';
  else if (settled > 0 && disc > 1) status = 'discrepancy';
  else if (settled > 0 && outstanding <= 1) status = 'settled';
  else if (expectedDate && expectedDate.getTime() < Date.now()) status = 'overdue';
  else if (settled > 0) status = 'partially_settled';
  else status = 'pending';
  await tx`update track.cod_settlements set status = ${status},
             expected_settlement_date = coalesce(expected_settlement_date, ${expectedDate ? expectedDate.toISOString().slice(0, 10) : null}::date)
           where shipment_id = ${shipmentId}`;
  if (status === 'overdue') {
    await openException(tx, brandId, shipmentId, 'cod_overdue', 'warning', 'finance',
      `COD payout overdue: ${outstanding.toFixed(2)} outstanding since ${expectedDate?.toISOString().slice(0, 10)}`, 'cod_overdue');
  }
  return status;
}

/** Finance OS export: one row per COD shipment, plain CSV/JSON, no ledger postings. */
export async function codExportRows(tx: Tx, brandId: string, from: Date, to: Date) {
  return tx`
    select o.order_number, s.tracking_number, coalesce(cc.label, s.courier_name) as courier, s.current_status,
           c.expected_amount, c.courier_charges, c.deductions, c.settled_amount, c.outstanding_amount, c.discrepancy_amount,
           c.settlement_reference, c.expected_settlement_date, c.settled_on, c.status
      from track.cod_settlements c join track.shipments s on s.id = c.shipment_id
      left join track.orders o on o.id = s.order_id
      left join track.courier_connections cc on cc.id = s.courier_connection_id
     where c.brand_id = ${brandId} and c.created_at between ${from} and ${to} and s.is_demo = false
     order by c.created_at`;
}

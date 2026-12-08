/**
 * Canonical shipment state machine.
 *
 * Stored on every shipment: the provider's original status (provider_status) and the canonical status
 * (current_status). Every event is kept in shipment_events, whether or not it changed the current status.
 *
 * Rules (deterministic, tested in tests/unit/status.test.ts):
 *  1. An event older than the shipment's current status time is stored in the history but never becomes
 *     current (out-of-order and late webhooks cannot regress a shipment). One exception: late-arriving
 *     forward progress (a strictly later step in the normal flow, while neither side is an exception or
 *     terminal) is applied, so a delayed "out for delivery" scan, or a staff entry timed to the minute, is not lost.
 *     The current status time never moves backwards.
 *  2. A terminal status (delivered, returned_to_origin, cancelled, lost) only changes through a newer
 *     event whose move is allowed from that terminal state (e.g. delivered -> return_requested), or
 *     through a verified correction recorded in the audit log.
 *  3. A newer event at a lower progress stage is accepted only when it is an exception, a return, or a
 *     re-attempt (e.g. delivery_attempted -> out_for_delivery the next day). Otherwise it is stored but
 *     ignored for the current status (stops noisy carriers bouncing "in transit" after "out for delivery").
 *  4. Unknown provider codes map to 'unknown' and never change the current status.
 */

export const STATUSES = [
  'order_placed', 'awaiting_confirmation', 'confirmed', 'processing', 'packed', 'ready_for_pickup', 'picked_up',
  'in_transit', 'at_sorting_facility', 'out_for_delivery', 'delivery_attempted', 'delivery_delayed', 'address_issue',
  'customer_unavailable', 'delivered', 'return_requested', 'returning_to_origin', 'returned_to_origin', 'lost', 'damaged',
  'cancelled', 'unknown',
] as const;
export type Status = (typeof STATUSES)[number];

export const isStatus = (s: string): s is Status => (STATUSES as readonly string[]).includes(s);

interface Meta { label: string; stage: number; rank: number; terminal?: boolean; exception?: boolean; returnFlow?: boolean }

/** rank orders statuses inside the forward flow; stage groups them for the customer progress bar. */
export const STATUS_META: Record<Status, Meta> = {
  order_placed:          { label: 'Order placed', stage: 0, rank: 0 },
  awaiting_confirmation: { label: 'Awaiting confirmation', stage: 0, rank: 1 },
  confirmed:             { label: 'Order confirmed', stage: 1, rank: 2 },
  processing:            { label: 'Processing', stage: 1, rank: 3 },
  packed:                { label: 'Packed', stage: 2, rank: 4 },
  ready_for_pickup:      { label: 'Ready for courier pickup', stage: 2, rank: 5 },
  picked_up:             { label: 'Picked up by courier', stage: 3, rank: 6 },
  in_transit:            { label: 'In transit', stage: 3, rank: 7 },
  at_sorting_facility:   { label: 'Arrived at sorting facility', stage: 3, rank: 7 },
  delivery_delayed:      { label: 'Delivery delayed', stage: 3, rank: 7, exception: true },
  damaged:               { label: 'Damaged in transit', stage: 3, rank: 7, exception: true },
  out_for_delivery:      { label: 'Out for delivery', stage: 4, rank: 8 },
  delivery_attempted:    { label: 'Delivery attempted', stage: 4, rank: 8, exception: true },
  address_issue:         { label: 'Address issue', stage: 4, rank: 8, exception: true },
  customer_unavailable:  { label: 'Customer unavailable', stage: 4, rank: 8, exception: true },
  delivered:             { label: 'Delivered', stage: 5, rank: 10, terminal: true },
  return_requested:      { label: 'Return requested', stage: 5, rank: 11, exception: true, returnFlow: true },
  returning_to_origin:   { label: 'Returning to sender', stage: 5, rank: 12, exception: true, returnFlow: true },
  returned_to_origin:    { label: 'Returned to sender', stage: 5, rank: 13, terminal: true, exception: true, returnFlow: true },
  lost:                  { label: 'Lost in transit', stage: 3, rank: 9, terminal: true, exception: true },
  cancelled:             { label: 'Cancelled', stage: 0, rank: 0, terminal: true },
  unknown:               { label: 'Status unavailable', stage: 0, rank: -1 },
};

/** Moves allowed out of a terminal status by a newer (non-correction) event. */
const FROM_TERMINAL: Partial<Record<Status, Status[]>> = {
  delivered: ['return_requested', 'returning_to_origin', 'returned_to_origin'],
  lost: ['delivered', 'returning_to_origin', 'returned_to_origin'],
  returned_to_origin: [],
  cancelled: [],
};

/** Customer progress bar steps. */
export const PROGRESS_STEPS = [
  { stage: 1, label: 'Confirmed' },
  { stage: 2, label: 'Packed' },
  { stage: 3, label: 'Dispatched' },
  { stage: 4, label: 'Out for delivery' },
  { stage: 5, label: 'Delivered' },
] as const;

export interface CurrentState { status: Status; at: Date }
export interface IncomingEvent { status: Status; at: Date; isCorrection?: boolean }

export type Decision = { apply: true } | { apply: false; reason: 'unknown_status' | 'older_than_current' | 'terminal' | 'regression' | 'same' };

export function decide(current: CurrentState, ev: IncomingEvent): Decision {
  if (ev.status === 'unknown') return { apply: false, reason: 'unknown_status' };
  if (ev.isCorrection) return { apply: true };
  const cur = STATUS_META[current.status];
  const next = STATUS_META[ev.status];
  if (ev.at.getTime() < current.at.getTime()) {
    const lateProgress = !cur.terminal && !cur.exception && !next.exception && !next.returnFlow && !next.terminal && next.rank > cur.rank && current.status !== 'unknown';
    return lateProgress ? { apply: true } : { apply: false, reason: 'older_than_current' };
  }
  if (ev.status === current.status) return { apply: false, reason: 'same' };

  if (cur.terminal) {
    return (FROM_TERMINAL[current.status] ?? []).includes(ev.status) ? { apply: true } : { apply: false, reason: 'terminal' };
  }
  if (current.status === 'unknown' || current.status === 'order_placed' || current.status === 'awaiting_confirmation') return { apply: true };
  if (next.rank >= cur.rank) return { apply: true };
  // Newer but lower in the flow: allowed for exceptions, the return flow, cancellation, or a re-attempt.
  if (next.exception || next.returnFlow || ev.status === 'cancelled') return { apply: true };
  if (cur.exception && !cur.returnFlow && next.rank >= 6) return { apply: true }; // e.g. delayed/attempted -> in transit / out for delivery
  return { apply: false, reason: 'regression' };
}

export const label = (s: string) => (isStatus(s) ? STATUS_META[s].label : s);

export type ExceptionKind = 'delayed' | 'failed_attempt' | 'address_issue' | 'customer_unavailable' | 'returning' | 'returned' | 'lost' | 'damaged';

/** Which operations task/exception a status opens (automation rules 6 and 10). */
export function exceptionFor(s: Status): { kind: ExceptionKind; severity: 'warning' | 'critical'; task: 'operations' | 'returns' } | null {
  switch (s) {
    case 'delivery_attempted': return { kind: 'failed_attempt', severity: 'warning', task: 'operations' };
    case 'customer_unavailable': return { kind: 'customer_unavailable', severity: 'warning', task: 'operations' };
    case 'address_issue': return { kind: 'address_issue', severity: 'critical', task: 'operations' };
    case 'delivery_delayed': return { kind: 'delayed', severity: 'warning', task: 'operations' };
    case 'return_requested':
    case 'returning_to_origin': return { kind: 'returning', severity: 'critical', task: 'returns' };
    case 'returned_to_origin': return { kind: 'returned', severity: 'critical', task: 'returns' };
    case 'lost': return { kind: 'lost', severity: 'critical', task: 'operations' };
    case 'damaged': return { kind: 'damaged', severity: 'critical', task: 'operations' };
    default: return null;
  }
}

/** Statuses that count as "dispatched" (the parcel has left our hands). */
export const DISPATCHED: Status[] = ['picked_up', 'in_transit', 'at_sorting_facility', 'out_for_delivery', 'delivery_attempted',
  'delivery_delayed', 'address_issue', 'customer_unavailable', 'delivered', 'lost', 'damaged'];
export const FAILED_ATTEMPT: Status[] = ['delivery_attempted', 'customer_unavailable', 'address_issue'];

/** Shipment list views used by the admin sidebar. */
export const VIEWS: Record<string, { title: string; statuses: Status[] | null }> = {
  all: { title: 'All shipments', statuses: null },
  awaiting: { title: 'Awaiting fulfillment', statuses: ['order_placed', 'awaiting_confirmation', 'confirmed', 'processing', 'packed', 'ready_for_pickup'] },
  in_transit: { title: 'In transit', statuses: ['picked_up', 'in_transit', 'at_sorting_facility', 'delivery_delayed', 'damaged'] },
  out_for_delivery: { title: 'Out for delivery', statuses: ['out_for_delivery'] },
  delivered: { title: 'Delivered', statuses: ['delivered'] },
  exceptions: { title: 'Delivery exceptions', statuses: ['delivery_attempted', 'delivery_delayed', 'address_issue', 'customer_unavailable', 'lost', 'damaged', 'unknown'] },
  failed: { title: 'Failed delivery attempts', statuses: FAILED_ATTEMPT },
  rto: { title: 'Return to origin', statuses: ['return_requested', 'returning_to_origin', 'returned_to_origin'] },
};

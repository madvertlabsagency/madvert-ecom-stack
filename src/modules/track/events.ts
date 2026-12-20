import type { Tx } from '@/core/db';
import { sha256 } from '@/core/crypto';
import { audit } from '@/core/audit';
import { enqueue } from '@/core/jobs';
import { decide, DISPATCHED, exceptionFor, FAILED_ATTEMPT, isStatus, label, type Status } from './status';

export type EventSource = 'manual' | 'csv' | 'shopify' | 'courier_api' | 'courier_webhook' | 'system' | 'demo';

export interface NewEvent {
  brandId: string;
  shipmentId: string;
  source: EventSource;
  providerCode: string;
  providerStatus?: string | null;
  /** Set when the caller already knows the canonical status (manual entry). Otherwise mapped from providerStatus. */
  canonicalStatus?: Status | null;
  description?: string | null;
  location?: string | null;
  occurredAt: Date;
  estimatedDeliveryAt?: Date | null;
  raw?: unknown;
  isCorrection?: boolean;
  correctionReason?: string | null;
  actorUserId?: string | null;
}

export interface RecordResult { inserted: boolean; applied: boolean; status: Status; reason?: string; eventId?: string }

/** Map a provider status to a canonical one. Brand mapping wins over the platform default. Never guesses. */
export async function mapStatus(tx: Tx, brandId: string, providerCode: string, providerStatus: string | null | undefined): Promise<Status> {
  if (!providerStatus) return 'unknown';
  const [row] = await tx`
    select canonical_status from track.courier_status_mappings
     where provider_code = ${providerCode} and lower(provider_status) = lower(${providerStatus})
       and (brand_id = ${brandId} or brand_id is null)
     order by brand_id nulls last limit 1`;
  return row && isStatus(row.canonical_status) ? row.canonical_status : 'unknown';
}

/**
 * Persist one tracking event and, when the state machine allows it, make it the shipment's current status.
 * Idempotent: the same event (same status, time, location) delivered twice is stored once.
 * Must run inside a transaction; it locks the shipment row so concurrent webhooks serialize.
 */
export async function recordEvent(tx: Tx, e: NewEvent): Promise<RecordResult> {
  const [ship] = await tx`
    select id, brand_id, current_status, current_status_at, dispatched_at, first_attempt_at, order_id
      from track.shipments where id = ${e.shipmentId} and brand_id = ${e.brandId} for update`;
  if (!ship) throw new Error('Shipment not found for brand');

  const status: Status = e.canonicalStatus ?? (await mapStatus(tx, e.brandId, e.providerCode, e.providerStatus));
  const dedupeKey = e.isCorrection
    ? `correction:${sha256(`${status}|${e.occurredAt.toISOString()}|${e.correctionReason ?? ''}|${Date.now()}`)}`
    : sha256([e.source === 'manual' || e.source === 'csv' ? 'staff' : e.source, e.providerStatus ?? status, e.occurredAt.toISOString(), (e.location ?? '').trim().toLowerCase()].join('|'));

  const d = decide({ status: ship.current_status as Status, at: new Date(ship.current_status_at) },
    { status, at: e.occurredAt, isCorrection: e.isCorrection });

  const inserted = await tx`
    insert into track.shipment_events (brand_id, shipment_id, source, provider_status, canonical_status, description, location,
      occurred_at, dedupe_key, is_correction, correction_reason, applied, raw, created_by)
    values (${e.brandId}, ${e.shipmentId}, ${e.source}, ${e.providerStatus ?? null}, ${status}, ${e.description ?? null},
      ${e.location ?? null}, ${e.occurredAt}, ${dedupeKey}, ${e.isCorrection ?? false}, ${e.correctionReason ?? null},
      ${d.apply}, ${e.raw === undefined ? null : tx.json(e.raw as never)}, ${e.actorUserId ?? null})
    on conflict (shipment_id, dedupe_key) do nothing
    returning id`;
  if (inserted.length === 0) return { inserted: false, applied: false, status, reason: 'duplicate' };
  const eventId = inserted[0]!.id as string;

  // Courier-provided ETA is stored whatever the decision, because it is newer information.
  if (e.estimatedDeliveryAt) {
    await tx`update track.shipments set estimated_delivery_at = ${e.estimatedDeliveryAt},
               estimated_delivery_source = ${e.providerCode === 'shopify' ? 'shopify' : 'courier'}
             where id = ${e.shipmentId}`;
  }
  if (e.source !== 'manual' && e.source !== 'csv') {
    await tx`update track.shipments set last_courier_update_at = greatest(coalesce(last_courier_update_at, ${e.occurredAt}), ${e.occurredAt})
             where id = ${e.shipmentId}`;
  }

  if (status === 'unknown') {
    await openException(tx, e.brandId, e.shipmentId, 'unmapped_status', 'warning', null,
      `Courier status "${e.providerStatus ?? '(empty)'}" from ${e.providerCode} has no mapping yet. Map it in Courier connections.`,
      `unmapped:${(e.providerStatus ?? '').toLowerCase()}`);
  }

  if (FAILED_ATTEMPT.includes(status)) {
    await tx`insert into track.delivery_attempts (brand_id, shipment_id, event_id, attempted_at, outcome, reason)
             values (${e.brandId}, ${e.shipmentId}, ${eventId}, ${e.occurredAt}, 'failed', ${e.description ?? label(status)})
             on conflict (shipment_id, attempted_at) do nothing`;
  }

  if (!d.apply) return { inserted: true, applied: false, status, reason: d.reason, eventId };

  const isDispatch = DISPATCHED.includes(status);
  await tx`
    update track.shipments set
      current_status = ${status},
      current_status_at = case when ${e.isCorrection ?? false} then ${e.occurredAt} else greatest(current_status_at, ${e.occurredAt}) end,
      provider_status = ${e.providerStatus ?? null},
      dispatched_at = case when ${isDispatch} and dispatched_at is null then ${e.occurredAt} else dispatched_at end,
      delivered_at = case when ${status} = 'delivered' then ${e.occurredAt} when ${e.isCorrection ?? false} then null else delivered_at end,
      first_attempt_at = case when ${FAILED_ATTEMPT.includes(status) || status === 'delivered'} and first_attempt_at is null then ${e.occurredAt} else first_attempt_at end,
      delivery_attempts = (select count(*) from track.delivery_attempts where shipment_id = ${e.shipmentId})
                          + case when ${status} = 'delivered' then 1 else 0 end
    where id = ${e.shipmentId}`;

  if (e.isCorrection) {
    await audit(tx, { brandId: e.brandId, actorUserId: e.actorUserId ?? null, action: 'shipment.status_corrected',
      entityType: 'shipment', entityId: e.shipmentId,
      details: { from: ship.current_status, to: status, reason: e.correctionReason ?? null } });
  }

  const ex = exceptionFor(status);
  if (ex) {
    await openException(tx, e.brandId, e.shipmentId, ex.kind, ex.severity, ex.task,
      `${label(status)}${e.description ? `: ${e.description}` : ''}`, `${ex.kind}:${e.occurredAt.toISOString()}`);
  }
  if (status === 'delivered') {
    await tx`update track.shipment_exceptions set status = 'resolved', resolved_at = now(), resolution_note = 'Delivered'
             where shipment_id = ${e.shipmentId} and status <> 'resolved' and kind in ('delayed', 'failed_attempt', 'customer_unavailable', 'stale_tracking')`;
    await tx`update track.cod_settlements set status = 'pending' where shipment_id = ${e.shipmentId} and status = 'awaiting_delivery'`;
  }

  // Downstream automations run as durable jobs (notifications, link generation, write-back).
  await enqueue(tx, 'shipment.status_changed', { shipmentId: e.shipmentId, status, eventId }, {
    brandId: e.brandId, idempotencyKey: `status_changed:${eventId}`, priority: 50,
  });
  return { inserted: true, applied: true, status, eventId };
}

export async function openException(tx: Tx, brandId: string, shipmentId: string, kind: string, severity: string,
  task: string | null, message: string, dedupeKey: string): Promise<void> {
  await tx`insert into track.shipment_exceptions (brand_id, shipment_id, kind, severity, message, task_type, dedupe_key)
           values (${brandId}, ${shipmentId}, ${kind}, ${severity}, ${message}, ${task}, ${dedupeKey})
           on conflict (shipment_id, dedupe_key) do nothing`;
}

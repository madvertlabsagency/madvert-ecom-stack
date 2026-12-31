import type { Tx } from '@/core/db';
import { enqueue } from '@/core/jobs';
import { audit } from '@/core/audit';
import { decrypt } from '@/core/crypto';
import { openException, recordEvent } from '../events';
import { DISPATCHED, type Status } from '../status';
import { ensureOrderToken, refreshTokenExpiry, trackingUrl } from '../tokens';
import { planNotifications } from '../notifications/dispatch';
import { recomputeCodStatus } from '../cod';
import { graphql, type StoreRow } from '../shopify/client';
import { adapterFor } from '../couriers/registry';
import type { AdapterContext } from '../couriers/types';

/** The 12 workflow rules from the brief, with their configurable thresholds. */
export const RULES: { key: string; title: string; description: string; defaults: Record<string, number | boolean> }[] = [
  { key: 'import_shopify_orders', title: 'Import Shopify orders', description: 'When Shopify creates or updates an order, import it.', defaults: {} },
  { key: 'upsert_shipment_on_tracking', title: 'Create shipment from tracking number', description: 'When a fulfillment gets a tracking number, create or update its shipment.', defaults: {} },
  { key: 'normalize_courier_events', title: 'Normalize courier updates', description: 'Map courier statuses to canonical statuses and store every event.', defaults: {} },
  { key: 'generate_tracking_link', title: 'Generate secure tracking link', description: 'When a shipment is dispatched, create its branded tracking link (and write it to Shopify if enabled).', defaults: {} },
  { key: 'notify_out_for_delivery', title: 'Out-for-delivery message', description: 'Send the authorized out-for-delivery notification.', defaults: {} },
  { key: 'task_on_failed_attempt', title: 'Task on failed delivery', description: 'Open an operations task when a delivery attempt fails.', defaults: {} },
  { key: 'alert_transit_sla', title: 'Transit SLA alert', description: 'Alert staff when a shipment stays in transit longer than the courier SLA.', defaults: { grace_hours: 0 } },
  { key: 'refresh_stale_tracking', title: 'Refresh stale tracking', description: 'Schedule a refresh when courier data has not changed for a while.', defaults: { stale_hours: 36 } },
  { key: 'on_delivered', title: 'On delivery', description: 'Close delivery tasks, start the COD settlement clock, expire the link later.', defaults: {} },
  { key: 'task_on_return', title: 'Return handling task', description: 'Open a returns task when a shipment heads back to origin.', defaults: {} },
  { key: 'alert_cod_overdue', title: 'COD overdue alert', description: 'Alert finance when a COD payout passes its expected date.', defaults: {} },
  { key: 'alert_courier_api_failure', title: 'Courier API failure alert', description: 'Retry courier calls safely and alert admins after repeated failures.', defaults: { failures_before_alert: 3 } },
];

export async function ensureDefaultRules(tx: Tx, brandId: string): Promise<void> {
  for (const r of RULES) {
    await tx`insert into track.automation_rules (brand_id, rule_key, enabled, config) values (${brandId}, ${r.key}, true, ${tx.json(r.defaults as never)})
             on conflict (brand_id, rule_key) do nothing`;
  }
}

async function ruleOn(tx: Tx, brandId: string, key: string): Promise<{ on: boolean; config: Record<string, number> }> {
  const [r] = await tx`select r.enabled, r.config, b.automations_paused from core.brands b
                        left join track.automation_rules r on r.brand_id = b.id and r.rule_key = ${key} where b.id = ${brandId}`;
  if (!r || r.automations_paused) return { on: false, config: {} };
  const def = RULES.find((x) => x.key === key)?.defaults ?? {};
  return { on: r.enabled ?? true, config: { ...def, ...(r.config ?? {}) } as Record<string, number> };
}

async function logRun(tx: Tx, brandId: string, key: string, shipmentId: string | null, outcome: 'executed' | 'skipped' | 'failed', message: string) {
  await tx`insert into track.automation_runs (brand_id, rule_key, shipment_id, outcome, message) values (${brandId}, ${key}, ${shipmentId}, ${outcome}, ${message})`;
}

/** Job: shipment.status_changed */
export async function onStatusChanged(tx: Tx, brandId: string, shipmentId: string, status: Status): Promise<void> {
  const [s] = await tx`select order_id, fulfillment_id, is_demo from track.shipments where id = ${shipmentId} and brand_id = ${brandId}`;
  if (!s) return;

  if (DISPATCHED.includes(status) && s.order_id) {
    const r = await ruleOn(tx, brandId, 'generate_tracking_link');
    if (r.on) {
      await ensureOrderToken(tx, brandId, s.order_id);
      await logRun(tx, brandId, 'generate_tracking_link', shipmentId, 'executed', 'Tracking link ready');
      if (s.fulfillment_id && !s.is_demo) {
        await enqueue(tx, 'shopify.writeback', { shipmentId }, { brandId, idempotencyKey: `writeback:${shipmentId}`, priority: 80 });
      }
    }
  }

  const planned = await planNotifications(tx, brandId, shipmentId, status);
  if (planned.length) await logRun(tx, brandId, 'notify_out_for_delivery', shipmentId, 'executed', `${planned.length} notification(s) queued for ${status}`);

  if (status === 'delivered') {
    const r = await ruleOn(tx, brandId, 'on_delivered');
    if (r.on) {
      await recomputeCodStatus(tx, brandId, shipmentId);
      await logRun(tx, brandId, 'on_delivered', shipmentId, 'executed', 'Delivery tasks closed, COD clock started');
    }
    await tx`update track.shipments set next_refresh_at = null where id = ${shipmentId}`;
  }
  if (['returned_to_origin', 'cancelled'].includes(status)) {
    await recomputeCodStatus(tx, brandId, shipmentId);
    await tx`update track.shipments set next_refresh_at = null where id = ${shipmentId}`;
  }
  if (s.order_id) await refreshTokenExpiry(tx, s.order_id);
}

/**
 * Job: shopify.writeback. Writes the branded link onto the Shopify fulfillment only when the store has
 * write-back enabled AND it was tested. notifyCustomer is false: this must not trigger Shopify emails.
 */
export async function writeBackTrackingUrl(tx: Tx, brandId: string, shipmentId: string): Promise<string> {
  const [r] = await tx`
    select s.tracking_number, s.courier_name, s.order_id, f.external_id as fulfillment_external_id, b.tracking_page_url,
           st.id as store_id, st.shop_domain, st.api_version, st.auth_mode, st.writeback_enabled, st.writeback_tested_at
      from track.shipments s join track.fulfillments f on f.id = s.fulfillment_id
      join track.orders o on o.id = s.order_id join core.stores st on st.id = o.store_id
      join core.brands b on b.id = s.brand_id
     where s.id = ${shipmentId} and s.brand_id = ${brandId}`;
  if (!r) return 'skipped: no Shopify fulfillment';
  if (!r.writeback_enabled || !r.writeback_tested_at) return 'skipped: write-back not enabled';
  if (!r.tracking_page_url || !r.tracking_number) return 'skipped: no tracking page URL or number';
  const token = await ensureOrderToken(tx, brandId, r.order_id);
  const url = trackingUrl(r.tracking_page_url, token);
  const store: StoreRow = { id: r.store_id, brand_id: brandId, shop_domain: r.shop_domain, api_version: r.api_version, auth_mode: r.auth_mode };
  const data = await graphql<{ fulfillmentTrackingInfoUpdate: { userErrors: { message: string }[] } }>(tx, store, `
    mutation($id: ID!, $t: FulfillmentTrackingInput!) {
      fulfillmentTrackingInfoUpdate(fulfillmentId: $id, trackingInfoInput: $t, notifyCustomer: false) { userErrors { field message } }
    }`, { id: `gid://shopify/Fulfillment/${r.fulfillment_external_id}`, t: { number: r.tracking_number, url, company: r.courier_name ?? undefined } });
  const errs = data.fulfillmentTrackingInfoUpdate.userErrors;
  if (errs.length) throw new Error(errs.map((e) => e.message).join('; '));
  await audit(tx, { brandId, actorKind: 'system', action: 'shopify.tracking_url_written', entityType: 'shipment', entityId: shipmentId });
  return 'written';
}

/** Job: tracking.refresh for one shipment, through its provider adapter (polling fallback). */
export async function refreshShipment(tx: Tx, brandId: string, shipmentId: string): Promise<string> {
  const [s] = await tx`
    select s.id, s.tracking_number, s.provider_code, s.courier_connection_id, s.fulfillment_id, cc.config, cc.poll_interval_minutes, cc.status as conn_status,
           f.external_id as fulfillment_external_id, st.id as store_id, st.shop_domain, st.api_version, st.auth_mode, st.status as store_status
      from track.shipments s left join track.courier_connections cc on cc.id = s.courier_connection_id
      left join track.fulfillments f on f.id = s.fulfillment_id
      left join track.orders o on o.id = s.order_id left join core.stores st on st.id = o.store_id
     where s.id = ${shipmentId} and s.brand_id = ${brandId}`;
  if (!s || !s.tracking_number) return 'skipped';
  const interval = Number(s.poll_interval_minutes ?? 180);

  if (s.provider_code === 'shopify' || (!s.courier_connection_id && s.fulfillment_external_id)) {
    if (!s.store_id || s.store_status !== 'verified') return 'skipped: Shopify store not verified';
    const store: StoreRow = { id: s.store_id, brand_id: brandId, shop_domain: s.shop_domain, api_version: s.api_version, auth_mode: s.auth_mode };
    const data = await graphql<{ fulfillment: { displayStatus: string | null; estimatedDeliveryAt: string | null; events: { nodes: { status: string; happenedAt: string; message: string | null; city: string | null; province: string | null; estimatedDeliveryAt: string | null }[] } } | null }>(
      tx, store, `query($id: ID!) { fulfillment(id: $id) { displayStatus estimatedDeliveryAt
        events(first: 50, sortKey: HAPPENED_AT) { nodes { status happenedAt message city province estimatedDeliveryAt } } } }`,
      { id: `gid://shopify/Fulfillment/${s.fulfillment_external_id}` });
    let applied = 0;
    for (const ev of data.fulfillment?.events.nodes ?? []) {
      const r = await recordEvent(tx, { brandId, shipmentId, source: 'courier_api', providerCode: 'shopify', providerStatus: ev.status,
        description: ev.message, location: [ev.city, ev.province].filter(Boolean).join(', ') || null, occurredAt: new Date(ev.happenedAt),
        estimatedDeliveryAt: ev.estimatedDeliveryAt ? new Date(ev.estimatedDeliveryAt) : null });
      if (r.applied) applied++;
    }
    await tx`update track.shipments set next_refresh_at = now() + make_interval(mins => ${interval}) where id = ${shipmentId}`;
    return `shopify: ${applied} applied`;
  }

  const adapter = adapterFor(s.provider_code);
  if (!adapter?.fetchTracking || s.conn_status !== 'verified') {
    await tx`update track.shipments set next_refresh_at = null where id = ${shipmentId}`;
    return `skipped: ${s.provider_code} has no verified polling integration`;
  }
  const ctx: AdapterContext = {
    brandId, connectionId: s.courier_connection_id, config: s.config ?? {},
    secret: async (name) => {
      const [x] = await tx`select ciphertext from core.integration_secrets where owner_kind = 'connection' and owner_id = ${s.courier_connection_id} and name = ${name}`;
      return x ? decrypt(x.ciphertext) : null;
    },
  };
  const [result] = await adapter.fetchTracking(ctx, [s.tracking_number]);
  let applied = 0;
  for (const ev of result?.events ?? []) {
    const r = await recordEvent(tx, { brandId, shipmentId, source: 'courier_api', providerCode: s.provider_code, providerStatus: ev.providerStatus,
      canonicalStatus: ev.canonicalStatus ?? null, description: ev.description, location: ev.location, occurredAt: ev.occurredAt,
      estimatedDeliveryAt: ev.estimatedDeliveryAt ?? result?.estimatedDeliveryAt ?? null, raw: ev.raw });
    if (r.applied) applied++;
  }
  await tx`update track.shipments set next_refresh_at = now() + make_interval(mins => ${interval}) where id = ${shipmentId}`;
  return `${s.provider_code}: ${applied} applied`;
}

/** Pulls what changed in Shopify, InstaWorld and Klaviyo since the last run, so orders stay current without webhooks. */
export async function queueImports(tx: Tx, brandId: string): Promise<number> {
  const slot = Math.floor(Date.now() / 900_000);
  let n = 0;
  if ((await ruleOn(tx, brandId, 'import_shopify_orders')).on) {
    for (const s of await tx`select id, last_order_sync_at from core.stores where brand_id = ${brandId} and status = 'verified'`) {
      const since = new Date(s.last_order_sync_at ? new Date(s.last_order_sync_at).getTime() - 3600_000 : Date.now() - 60 * 86400_000).toISOString();
      if (await enqueue(tx, 'shopify.import_orders', { storeId: s.id, cursor: null, since }, { brandId, idempotencyKey: `import:${s.id}:slot:${slot}`, maxAttempts: 3 })) n++;
    }
  }
  for (const c of await tx`select id from track.courier_connections where brand_id = ${brandId} and provider_code = 'instaworld' and status = 'verified'`) {
    if (await enqueue(tx, 'insta.sync', { connectionId: c.id }, { brandId, idempotencyKey: `insta:${c.id}:slot:${slot}`, priority: 130, maxAttempts: 3 })) n++;
  }
  for (const c of await tx`select id from core.integration_connections where brand_id = ${brandId} and provider = 'klaviyo' and status = 'verified'`) {
    if (await enqueue(tx, 'klaviyo.sync', { connectionId: c.id }, { brandId, idempotencyKey: `klaviyo:${c.id}:slot:${slot}`, priority: 140, maxAttempts: 3 })) n++;
  }
  // Also without new orders: a product cost entered since the last run completes the sales that were waiting for it.
  for (const s of await tx`select 1 from profit.brand_settings where brand_id = ${brandId} and exists (select 1 from track.orders where brand_id = ${brandId} and source = 'shopify' and amounts is not null)`) {
    if (s && await enqueue(tx, 'profit.shopify_sales', {}, { brandId, idempotencyKey: `sales:${brandId}:slot:${slot}`, priority: 150, maxAttempts: 3 })) n++;
  }
  // Also without new orders: a courier pickup turns reserved stock into shipped stock.
  for (const s of await tx`select 1 from supply.settings where brand_id = ${brandId} and orders_from is not null and not is_demo`) {
    if (s && await enqueue(tx, 'supply.order_stock', {}, { brandId, idempotencyKey: `stock:${brandId}:slot:${slot}`, priority: 150, maxAttempts: 3 })) n++;
  }
  return n;
}

/** Scheduled sweep (every 15 minutes): SLA alerts, stale tracking, COD overdue, refresh scheduling, retention. */
export async function sweep(tx: Tx): Promise<Record<string, number>> {
  const counts = { importsQueued: 0, refreshQueued: 0, slaAlerts: 0, staleAlerts: 0, codUpdated: 0 };
  const brands = await tx`select id from core.brands where automations_paused = false`;
  for (const { id: brandId } of brands) {
    counts.importsQueued += await queueImports(tx, brandId);
    // Rule 8: stale tracking -> schedule refresh (and flag after 2x the threshold).
    const stale = await ruleOn(tx, brandId, 'refresh_stale_tracking');
    if (stale.on) {
      const due = await tx`
        select s.id from track.shipments s join track.shipment_statuses st on st.code = s.current_status
         where s.brand_id = ${brandId} and not st.is_terminal and s.tracking_number is not null and s.is_demo = false
           and (s.next_refresh_at <= now() or (s.next_refresh_at is null and coalesce(s.last_courier_update_at, s.created_at) < now() - make_interval(hours => ${stale.config.stale_hours ?? 36})))
         limit 200`;
      for (const d of due) {
        if (await enqueue(tx, 'tracking.refresh', { shipmentId: d.id }, { brandId, idempotencyKey: `refresh:${d.id}:${Math.floor(Date.now() / 900000)}`, maxAttempts: 3 })) counts.refreshQueued++;
      }
      const veryStale = await tx`
        select s.id from track.shipments s join track.shipment_statuses st on st.code = s.current_status
         where s.brand_id = ${brandId} and not st.is_terminal and s.dispatched_at is not null and s.is_demo = false
           and coalesce(s.last_courier_update_at, s.dispatched_at) < now() - make_interval(hours => ${2 * (stale.config.stale_hours ?? 36)})`;
      for (const v of veryStale) {
        await openException(tx, brandId, v.id, 'stale_tracking', 'warning', 'operations', 'No courier update for an unusually long time', `stale:${new Date().toISOString().slice(0, 10)}`);
        counts.staleAlerts++;
      }
    }
    // Rule 7: transit SLA.
    const sla = await ruleOn(tx, brandId, 'alert_transit_sla');
    if (sla.on) {
      const late = await tx`
        select s.id, coalesce(cc.transit_sla_days, 5) as days from track.shipments s
          left join track.courier_connections cc on cc.id = s.courier_connection_id
         where s.brand_id = ${brandId} and s.is_demo = false and s.dispatched_at is not null
           and s.current_status in ('picked_up', 'in_transit', 'at_sorting_facility', 'delivery_delayed')
           and s.dispatched_at < now() - make_interval(days => coalesce(cc.transit_sla_days, 5)) - make_interval(hours => ${sla.config.grace_hours ?? 0})`;
      for (const l of late) {
        await openException(tx, brandId, l.id, 'delayed', 'warning', 'operations', `In transit longer than the ${l.days}-day courier SLA`, 'sla');
        await tx`insert into track.staff_notifications (brand_id, kind, title, link, dedupe_key)
                 values (${brandId}, 'sla', 'Shipment past transit SLA', ${`/shipments/${l.id}`}, ${`sla:${l.id}`}) on conflict (dedupe_key) do nothing`;
        counts.slaAlerts++;
      }
    }
    // Rule 11: COD overdue.
    const cod = await ruleOn(tx, brandId, 'alert_cod_overdue');
    if (cod.on) {
      const open = await tx`select shipment_id from track.cod_settlements where brand_id = ${brandId} and status in ('pending', 'partially_settled', 'overdue')`;
      for (const c of open) {
        const st = await recomputeCodStatus(tx, brandId, c.shipment_id);
        if (st === 'overdue') {
          await tx`insert into track.staff_notifications (brand_id, kind, title, link, dedupe_key)
                   values (${brandId}, 'cod_overdue', 'COD payout overdue', ${`/cod?status=overdue`}, ${`cod_overdue:${c.shipment_id}`}) on conflict (dedupe_key) do nothing`;
        }
        counts.codUpdated++;
      }
    }
  }
  return counts;
}

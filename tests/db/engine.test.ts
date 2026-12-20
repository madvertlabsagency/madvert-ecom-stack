import { describe, expect, it, beforeAll } from 'vitest';
import { asSystem, makeTenant, addStore, restOrder } from './helpers';
import { recordEvent } from '@/modules/track/events';
import { upsertShopifyOrder, applyShopifyFulfillmentEvent } from '@/modules/track/shopify/sync';
import { orderFromRest } from '@/modules/track/shopify/mapping';
import { lookupOrder, viewByToken } from '@/modules/track/public';
import { planNotifications } from '@/modules/track/notifications/dispatch';
import { importSettlementCsv, importShipmentsCsv } from '@/modules/track/csv';
import { recomputeCodStatus } from '@/modules/track/cod';
import { sweep } from '@/modules/track/automations/engine';
import { processWebhook, runJobs } from '@/modules/track/jobs';
import { dashboard } from '@/modules/track/analytics';

let T: Awaited<ReturnType<typeof makeTenant>>;
let storeId: string;
const at = (s: string) => new Date(s);

beforeAll(async () => {
  T = await makeTenant('EE Engine');
  storeId = await addStore(T.brandId, `ee-engine-${Date.now()}.myshopify.com`);
});

async function newShipment(tracking: string) {
  return asSystem(async (tx) => {
    const [s] = await tx`insert into track.shipments (brand_id, tracking_number, current_status_at) values (${T.brandId}, ${tracking}, ${new Date(0)}) returning id`;
    return s!.id as string;
  });
}

describe('event recording', () => {
  it('stores out-of-order events without regressing, deduplicates repeats', async () => {
    const id = await newShipment(`OOO-${Date.now()}`);
    await asSystem(async (tx) => {
      const base = { brandId: T.brandId, shipmentId: id, source: 'courier_webhook' as const, providerCode: 'manual' };
      expect((await recordEvent(tx, { ...base, canonicalStatus: 'out_for_delivery', occurredAt: at('2026-12-03T09:00:00Z') })).applied).toBe(true);
      const late = await recordEvent(tx, { ...base, canonicalStatus: 'in_transit', occurredAt: at('2026-12-02T09:00:00Z') });
      expect(late).toMatchObject({ inserted: true, applied: false, reason: 'older_than_current' });
      const dup = await recordEvent(tx, { ...base, canonicalStatus: 'out_for_delivery', occurredAt: at('2026-12-03T09:00:00Z') });
      expect(dup).toMatchObject({ inserted: false, reason: 'duplicate' });
      await recordEvent(tx, { ...base, canonicalStatus: 'delivery_attempted', description: 'Customer not home', occurredAt: at('2026-12-03T12:00:00Z') });
      await recordEvent(tx, { ...base, canonicalStatus: 'out_for_delivery', occurredAt: at('2026-12-04T09:00:00Z') });
      await recordEvent(tx, { ...base, canonicalStatus: 'delivered', occurredAt: at('2026-12-04T12:00:00Z') });
      const [s] = await tx`select current_status, delivery_attempts, delivered_at, dispatched_at from track.shipments where id = ${id}`;
      expect(s!.current_status).toBe('delivered');
      expect(s!.delivery_attempts).toBe(2);
      const ev = await tx`select count(*)::int n from track.shipment_events where shipment_id = ${id}`;
      expect(ev[0]!.n).toBe(5);
      const ex = await tx`select kind, status from track.shipment_exceptions where shipment_id = ${id}`;
      expect(ex.find((e) => e.kind === 'failed_attempt')?.status).toBe('resolved'); // closed on delivery
    });
  });
  it('requires a correction to undo a terminal status, and audits it', async () => {
    const id = await newShipment(`COR-${Date.now()}`);
    await asSystem(async (tx) => {
      const base = { brandId: T.brandId, shipmentId: id, source: 'manual' as const, providerCode: 'manual' };
      await recordEvent(tx, { ...base, canonicalStatus: 'delivered', occurredAt: at('2026-12-03T09:00:00Z') });
      expect((await recordEvent(tx, { ...base, canonicalStatus: 'in_transit', occurredAt: at('2026-12-03T10:00:00Z') })).applied).toBe(false);
      const c = await recordEvent(tx, { ...base, canonicalStatus: 'out_for_delivery', occurredAt: at('2026-12-03T11:00:00Z'), isCorrection: true, correctionReason: 'Courier marked delivered by mistake' });
      expect(c.applied).toBe(true);
      const [s] = await tx`select current_status, delivered_at from track.shipments where id = ${id}`;
      expect(s).toMatchObject({ current_status: 'out_for_delivery', delivered_at: null });
      const [a] = await tx`select details from core.audit_logs where entity_id = ${id} and action = 'shipment.status_corrected'`;
      expect(a!.details.reason).toContain('by mistake');
    });
  });
  it('never guesses unknown courier wording; flags it for mapping', async () => {
    const id = await newShipment(`UNK-${Date.now()}`);
    await asSystem(async (tx) => {
      const r = await recordEvent(tx, { brandId: T.brandId, shipmentId: id, source: 'courier_webhook', providerCode: 'generic', providerStatus: 'Consignment Booked At Origin', occurredAt: new Date() });
      expect(r).toMatchObject({ status: 'unknown', applied: false });
      const [x] = await tx`select kind from track.shipment_exceptions where shipment_id = ${id}`;
      expect(x!.kind).toBe('unmapped_status');
      await tx`insert into track.courier_status_mappings (brand_id, provider_code, provider_status, canonical_status) values (${T.brandId}, 'generic', 'Out For Delivery Today', 'out_for_delivery')`;
      const r2 = await recordEvent(tx, { brandId: T.brandId, shipmentId: id, source: 'courier_webhook', providerCode: 'generic', providerStatus: 'out for delivery today', occurredAt: new Date() });
      expect(r2).toMatchObject({ status: 'out_for_delivery', applied: true });
    });
  });
});

describe('Shopify sync', () => {
  const ORDER_ID = 700000 + Math.floor(Math.random() * 99999);
  it('is idempotent and supports several parcels per order', async () => {
    const created = restOrder({ id: ORDER_ID, name: `#${ORDER_ID}` });
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(created)));
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(created)));
    const fulfilled = restOrder({ id: ORDER_ID, name: `#${ORDER_ID}`, updated_at: '2026-12-02T10:00:00+05:00', fulfillments: [
      { id: 1, status: 'success', shipment_status: 'in_transit', tracking_company: 'Leopards Courier', tracking_numbers: [`LP${ORDER_ID}A`, `LP${ORDER_ID}B`],
        tracking_urls: ['https://courier.example/a', 'https://brand.example/pages/tracking#t=xyz'], created_at: '2026-12-02T09:00:00+05:00', updated_at: '2026-12-02T10:00:00+05:00' }] });
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(fulfilled)));
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(fulfilled)));
    const rows = await asSystem((tx) => tx`select s.tracking_number, s.current_status, s.courier_tracking_url from track.shipments s join track.orders o on o.id = s.order_id
                                           where o.external_id = ${String(ORDER_ID)} and o.brand_id = ${T.brandId} order by s.tracking_number nulls first`);
    expect(rows).toHaveLength(2); // placeholder adopted by first parcel, second parcel added; no duplicates
    expect(rows.map((r) => r.tracking_number)).toEqual([`LP${ORDER_ID}A`, `LP${ORDER_ID}B`]);
    expect(rows.every((r) => r.current_status === 'in_transit')).toBe(true);
    expect(rows[1]!.courier_tracking_url).toBeNull(); // our branded URL is never stored as the courier URL
    const orders = await asSystem((tx) => tx`select count(*)::int n from track.orders where external_id = ${String(ORDER_ID)} and brand_id = ${T.brandId}`);
    expect(orders[0]!.n).toBe(1);
    const cod = await asSystem((tx) => tx`select count(*)::int n from track.cod_settlements c join track.shipments s on s.id = c.shipment_id join track.orders o on o.id = s.order_id where o.external_id = ${String(ORDER_ID)}`);
    expect(cod[0]!.n).toBe(1); // COD expected once per order
  });
  it('ignores stale payloads (older updated_at)', async () => {
    const stale = restOrder({ id: ORDER_ID, name: `#${ORDER_ID}`, updated_at: '2026-11-30T10:00:00+05:00', financial_status: 'refunded' });
    const r = await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(stale)));
    expect(r.skipped).toBe('stale');
  });
  it('applies fulfillment events and the courier ETA', async () => {
    const out = await asSystem((tx) => applyShopifyFulfillmentEvent(tx, T.brandId, { fulfillment_id: 1, status: 'out_for_delivery', happened_at: '2026-12-03T08:00:00+05:00', city: 'Lahore', estimated_delivery_at: '2026-12-03T18:00:00+05:00' }));
    expect(out).toBe('applied');
    const [s] = await asSystem((tx) => tx`select current_status, estimated_delivery_source from track.shipments where tracking_number = ${`LP${ORDER_ID}A`}`);
    expect(s).toMatchObject({ current_status: 'out_for_delivery', estimated_delivery_source: 'shopify' });
  });
  it('cancels undispatched parcels when the order is cancelled', async () => {
    const id = ORDER_ID + 1;
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(restOrder({ id, name: `#${id}` }))));
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(restOrder({ id, name: `#${id}`, cancelled_at: '2026-12-01T12:00:00+05:00', updated_at: '2026-12-01T12:00:00+05:00' }))));
    const [s] = await asSystem((tx) => tx`select s.current_status from track.shipments s join track.orders o on o.id = s.order_id where o.external_id = ${String(id)}`);
    expect(s!.current_status).toBe('cancelled');
  });

  it('processes a stored webhook through the durable queue exactly once', async () => {
    const shop = (await asSystem((tx) => tx`select shop_domain from core.stores where id = ${storeId}`))[0]!.shop_domain;
    const id = ORDER_ID + 2;
    const evId = await asSystem(async (tx) => {
      const [w] = await tx`insert into core.webhook_events (source, brand_id, topic, external_id, shop_domain, payload, signature_valid)
                           values ('shopify', ${T.brandId}, 'orders/create', ${`wh-${id}`}, ${shop}, ${tx.json(restOrder({ id, name: `#${id}` }) as never)}, true) returning id`;
      await tx`insert into core.background_jobs (brand_id, type, payload, idempotency_key) values (${T.brandId}, 'webhook.process', ${tx.json({ webhookEventId: w!.id } as never)}, ${`webhook:${w!.id}`})`;
      return w!.id as string;
    });
    await runJobs('test-worker', 10_000, 20); // other test files share the queue, so check this job rather than totals
    const [job] = await asSystem((tx) => tx`select status, attempts from core.background_jobs where idempotency_key = ${`webhook:${evId}`}`);
    expect(job).toMatchObject({ status: 'succeeded', attempts: 1 });
    const [w] = await asSystem((tx) => tx`select status from core.webhook_events where id = ${evId}`);
    expect(w!.status).toBe('processed');
    expect(await asSystem((tx) => processWebhook(tx, evId))).toBe('already handled');
  });
});

describe('customer lookup and public view', () => {
  const ORDER_ID = 800000 + Math.floor(Math.random() * 99999);
  beforeAll(async () => {
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(restOrder({ id: ORDER_ID, name: `#${ORDER_ID}`, fulfillments: [
      { id: 2, status: 'success', shipment_status: 'in_transit', tracking_company: 'Leopards', tracking_number: `LV${ORDER_ID}`, tracking_url: 'https://courier.example/x', updated_at: '2026-12-02T10:00:00+05:00' }] }))));
  });
  it('rejects order number alone, wrong contact, and accepts email or full phone', async () => {
    expect(await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `#${ORDER_ID}` }, '1.1.1.1', null))).toEqual({ ok: false, error: 'invalid' });
    expect(await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `#${ORDER_ID}`, contact: 'other@example.com' }, '1.1.1.2', null))).toEqual({ ok: false, error: 'not_found' });
    expect(await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `${ORDER_ID}`, contact: '4567' }, '1.1.1.3', null))).toEqual({ ok: false, error: 'invalid' });
    const byEmail = await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `${ORDER_ID}`, contact: 'AYESHA@example.com' }, '1.1.1.4', null));
    expect(byEmail.ok).toBe(true);
    const byPhone = await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `#${ORDER_ID}`, contact: '0300 1234567' }, '1.1.1.5', null));
    expect(byPhone.ok).toBe(true);
  });
  it('never exposes personal or internal data in the public view', async () => {
    const r = await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `#${ORDER_ID}`, contact: 'ayesha@example.com' }, '1.1.1.6', null));
    if (!r.ok) throw new Error('lookup failed');
    const json = JSON.stringify(r.view);
    for (const secret of ['ayesha@example.com', '3001234567', '12 Secret Street', 'Punjab', 'Cash on Delivery', '2999', 'raw', 'provider_status', 'brand_id']) expect(json).not.toContain(secret);
    expect(r.view.shipments[0]).toMatchObject({ status: 'in_transit', trackingNumber: `LV${ORDER_ID}`, courierTrackingUrl: 'https://courier.example/x' });
    expect(r.view.shipments[0]!.estimatedDelivery).toBeNull();
    expect(r.view.items[0]!.title).toContain('Shilajit');
    const v2 = await asSystem((tx) => viewByToken(tx, T.brandId, r.view.token, '1.1.1.7'));
    expect(v2.ok).toBe(true);
    const other = await makeTenant('Other brand');
    expect(await asSystem((tx) => viewByToken(tx, other.brandId, r.view.token, '1.1.1.8'))).toEqual({ ok: false, error: 'not_found' }); // token is brand-scoped
  });
  it('rate limits guessing from one IP', async () => {
    const results = [];
    for (let i = 0; i < 10; i++) results.push(await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `#${9000 + i}`, contact: `x${i}@example.com` }, '9.9.9.9', null)));
    expect(results.slice(0, 8).every((r) => !r.ok && r.error === 'not_found')).toBe(true);
    expect(results.slice(8).every((r) => !r.ok && r.error === 'rate_limited')).toBe(true);
  });
  it('lets the logged-in Shopify customer who owns the order skip verification', async () => {
    const id = ORDER_ID + 7;
    await asSystem((tx) => upsertShopifyOrder(tx, T.brandId, storeId, orderFromRest(restOrder({ id, name: `#${id}` }))));
    const r = await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `#${id}`, contact: 'someone@else.pk' }, '1.1.2.1', '555'));
    expect(r.ok).toBe(true);
    const r2 = await asSystem((tx) => lookupOrder(tx, T.brandId, { order: `#${id}`, contact: 'someone@else.pk' }, '1.1.2.2', '556'));
    expect(r2.ok).toBe(false); // a different logged-in customer gets nothing
  });
});

describe('notifications', () => {
  it('creates one message per milestone and channel, skips when messaging is off', async () => {
    const id = await newShipment(`NT-${Date.now()}`);
    await asSystem(async (tx) => {
      await tx`insert into track.notification_templates (brand_id, event, channel, enabled, urgent, body) values (${T.brandId}, 'out_for_delivery', 'whatsapp', true, true, 'Hi {{first_name}}')
               on conflict (brand_id, event, channel) do update set enabled = true`;
      await tx`insert into track.notification_templates (brand_id, event, channel, enabled, urgent, body) values (${T.brandId}, 'out_for_delivery', 'email', true, true, 'Hi')
               on conflict (brand_id, event, channel) do update set enabled = true`;
      const first = await planNotifications(tx, T.brandId, id, 'out_for_delivery');
      const again = await planNotifications(tx, T.brandId, id, 'out_for_delivery');
      expect(first).toHaveLength(0); // messaging_enabled = false -> logged as skipped, not queued
      expect(again).toHaveLength(0);
      const jobs = await tx`select status, skip_reason from track.notification_jobs where shipment_id = ${id}`;
      expect(jobs).toHaveLength(2);
      expect(jobs.every((j) => j.status === 'skipped')).toBe(true);
      await tx`update core.brands set messaging_enabled = true where id = ${T.brandId}`;
      const id2 = (await tx`insert into track.shipments (brand_id) values (${T.brandId}) returning id`)[0]!.id;
      expect(await planNotifications(tx, T.brandId, id2, 'out_for_delivery')).toHaveLength(1); // WhatsApp queued; email skipped because Shopify sends it
      const [em] = await tx`select skip_reason from track.notification_jobs where shipment_id = ${id2} and channel = 'email'`;
      expect(em!.skip_reason).toContain('Shopify');
      expect(await planNotifications(tx, T.brandId, id2, 'out_for_delivery')).toHaveLength(0);
      await tx`update core.brands set messaging_enabled = false where id = ${T.brandId}`;
    });
  });
});

describe('CSV import and COD', () => {
  it('imports events from CSV without duplicates and reports bad rows', async () => {
    const csv = `order_number,tracking_number,courier,status,occurred_at,description,location,cod_amount,city
,CSV${Date.now()},leopards,in_transit,2026-12-02T10:00:00+05:00,Left hub,Lahore,1500,Karachi
,CSV${Date.now()},leopards,Shipment Arrived,2026-12-03T10:00:00+05:00,,Karachi,,Karachi
,,leopards,delivered,2026-12-03T10:00:00+05:00,,,,
,BAD1,leopards,delivered,not-a-date,,,,`;
    const r1 = await asSystem((tx) => importShipmentsCsv(tx, T.brandId, csv, T.userId));
    expect(r1).toMatchObject({ total: 4, succeeded: 2, failed: 2 });
    const r2 = await asSystem((tx) => importShipmentsCsv(tx, T.brandId, csv, T.userId));
    expect(r2.rows[0]!.message).toContain('Duplicate');
  });
  it('requires settlement evidence and computes outstanding, discrepancy and overdue', async () => {
    const tn = `COD${Date.now()}`;
    const id = await asSystem(async (tx) => {
      const [s] = await tx`insert into track.shipments (brand_id, tracking_number, cod_amount, current_status_at) values (${T.brandId}, ${tn}, 3000, ${new Date(0)}) returning id`;
      await tx`insert into track.cod_settlements (brand_id, shipment_id, expected_amount) values (${T.brandId}, ${s!.id}, 3000)`;
      await recordEvent(tx, { brandId: T.brandId, shipmentId: s!.id, source: 'manual', providerCode: 'manual', canonicalStatus: 'delivered', occurredAt: new Date(Date.now() - 20 * 86400000) });
      return s!.id as string;
    });
    expect(await asSystem((tx) => recomputeCodStatus(tx, T.brandId, id))).toBe('overdue'); // delivered 20 days ago, no evidence
    const rep = await asSystem((tx) => importSettlementCsv(tx, T.brandId, { courierConnectionId: null, reference: `PAY-${tn}`, settledOn: '2026-12-08', evidencePath: null,
      text: `tracking_number,cod_amount,courier_charges,deductions,net_amount\n${tn},3000,250,0,2750`, actorUserId: T.userId }));
    expect(rep.succeeded).toBe(1);
    const [c] = await asSystem((tx) => tx`select status, outstanding_amount from track.cod_settlements where shipment_id = ${id}`);
    expect(c).toMatchObject({ status: 'settled', outstanding_amount: '0.00' });
    await asSystem((tx) => importSettlementCsv(tx, T.brandId, { courierConnectionId: null, reference: `PAY-${tn}`, settledOn: '2026-12-08', evidencePath: null,
      text: `tracking_number,cod_amount,courier_charges,deductions,net_amount\n${tn},3000,250,0,2000`, actorUserId: T.userId }));
    const [c2] = await asSystem((tx) => tx`select status, outstanding_amount from track.cod_settlements where shipment_id = ${id}`);
    expect(c2).toMatchObject({ status: 'overdue', outstanding_amount: '750.00' }); // re-import overwrote, did not double count
  });
});

describe('automation sweep and analytics', () => {
  it('flags shipments past the transit SLA', async () => {
    const id = await newShipment(`SLA-${Date.now()}`);
    await asSystem((tx) => recordEvent(tx, { brandId: T.brandId, shipmentId: id, source: 'manual', providerCode: 'manual', canonicalStatus: 'in_transit', occurredAt: new Date(Date.now() - 9 * 86400000) }));
    await asSystem((tx) => sweep(tx));
    const [x] = await asSystem((tx) => tx`select kind, message from track.shipment_exceptions where shipment_id = ${id} and kind = 'delayed'`);
    expect(x!.message).toContain('SLA');
  });
  it('computes dashboard metrics from stored rows only', async () => {
    const d = await asSystem((tx) => dashboard(tx, { brandId: T.brandId, from: new Date(Date.now() - 86400000 * 400), to: new Date(Date.now() + 86400000) }));
    expect(d.kpis.total_shipments).toBeGreaterThan(5);
    expect(d.kpis.delivered).toBeGreaterThan(0);
    expect(d.kpis.delivery_success_rate).toBeGreaterThan(0);
    const empty = await makeTenant('Empty brand');
    const e = await asSystem((tx) => dashboard(tx, { brandId: empty.brandId, from: new Date(0), to: new Date() }));
    expect(e.kpis.total_shipments).toBe(0);
    expect(e.kpis.delivery_success_rate).toBeNull(); // no data -> no number, not 0% or 100%
  });
});

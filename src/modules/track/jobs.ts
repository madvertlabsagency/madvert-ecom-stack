import { asSystem, type Tx } from '@/core/db';
import { backoffSeconds, enqueue } from '@/core/jobs';
import { decrypt } from '@/core/crypto';
import { recordEvent, openException } from './events';
import { onStatusChanged, refreshShipment, sweep, writeBackTrackingUrl } from './automations/engine';
import { sendNotification } from './notifications/dispatch';
import { applyShopifyFulfillmentEvent, upsertShopifyOrder } from './shopify/sync';
import { fulfillmentFromRest, orderFromRest } from './shopify/mapping';
import { importOrdersPage } from './shopify/importer';
import { adapterFor } from './couriers/registry';
import { syncInsta } from './couriers/instaworld';
import { syncKlaviyo } from '@/modules/erp/connections';
import { syncShopifySales } from '@/modules/profit/shopify';
import { syncOrderStock } from '@/modules/supply/orders';
import { syncFromTrack } from '@/modules/engage/sync';
import type { Status } from './status';

type Handler = (tx: Tx, payload: any, job: { id: number; brand_id: string | null; attempts: number }) => Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const HANDLERS: Record<string, Handler> = {
  'webhook.process': (tx, p) => processWebhook(tx, p.webhookEventId),
  'shipment.status_changed': (tx, p, j) => onStatusChanged(tx, j.brand_id!, p.shipmentId, p.status as Status),
  'notification.send': (tx, p) => sendNotification(tx, p.notificationJobId),
  'shopify.writeback': (tx, p, j) => writeBackTrackingUrl(tx, j.brand_id!, p.shipmentId),
  'shopify.import_orders': (tx, p, j) => importOrdersPage(tx, j.brand_id!, p.storeId, p.cursor ?? null, p.since ?? null, p.orderId),
  'tracking.refresh': (tx, p, j) => refreshShipment(tx, j.brand_id!, p.shipmentId),
  'insta.sync': (tx, p, j) => syncInsta(tx, j.brand_id!, p.connectionId),
  'klaviyo.sync': (tx, p, j) => syncKlaviyo(tx, j.brand_id!, p.connectionId),
  'customers.sync': (tx, _p, j) => syncCustomers(tx, j.brand_id!),
  'profit.shopify_sales': (tx, _p, j) => bookSales(tx, j.brand_id!),
  'supply.order_stock': (tx, _p, j) => orderStock(tx, j.brand_id!),
  'automation.sweep': (tx) => sweep(tx),
};

/** New orders reach the Customers app through its own sync, once that app is set up for the brand. */
async function syncCustomers(tx: Tx, brandId: string) {
  const [s] = await tx`select s.is_demo, b.timezone from engage.settings s join core.brands b on b.id = s.brand_id where s.brand_id = ${brandId}`;
  if (!s || s.is_demo) return 'skipped';
  return syncFromTrack(tx, brandId, new Intl.DateTimeFormat('en-CA', { timeZone: s.timezone ?? 'Asia/Karachi' }).format(new Date()));
}

async function brandToday(tx: Tx, brandId: string) {
  const [b] = await tx`select timezone from core.brands where id = ${brandId}`;
  return new Intl.DateTimeFormat('en-CA', { timeZone: b?.timezone ?? 'Asia/Karachi' }).format(new Date());
}
const bookSales = async (tx: Tx, brandId: string) => syncShopifySales(tx, brandId, await brandToday(tx, brandId));
const orderStock = async (tx: Tx, brandId: string) => syncOrderStock(tx, brandId, await brandToday(tx, brandId));

/** Webhook rows are stored before we acknowledge Shopify; this job does the actual work. */
export async function processWebhook(tx: Tx, webhookEventId: string): Promise<string> {
  const [ev] = await tx`select * from core.webhook_events where id = ${webhookEventId} for update`;
  if (!ev || ev.status === 'processed' || ev.status === 'ignored') return 'already handled';
  await tx`update core.webhook_events set status = 'processing', attempts = attempts + 1 where id = ${ev.id}`;
  let outcome = 'ignored';

  if (ev.source === 'shopify') {
    const [store] = await tx`select id, brand_id from core.stores where shop_domain = ${ev.shop_domain} and status <> 'disabled'`;
    if (!store) outcome = 'ignored: unknown shop';
    else {
      const p = ev.payload;
      const [rule] = await tx`select r.enabled from track.automation_rules r where r.brand_id = ${store.brand_id} and r.rule_key = 'import_shopify_orders'`;
      switch (ev.topic) {
        case 'orders/create':
        case 'orders/updated':
        case 'orders/cancelled':
        case 'orders/fulfilled':
        case 'orders/partially_fulfilled':
          if (rule && rule.enabled === false) { outcome = 'ignored: import rule disabled'; break; }
          await upsertShopifyOrder(tx, store.brand_id, store.id, orderFromRest(p));
          outcome = 'processed';
          break;
        case 'fulfillments/create':
        case 'fulfillments/update': {
          const [o] = await tx`select id from track.orders where brand_id = ${store.brand_id} and source = 'shopify' and external_id = ${String(p.order_id)}`;
          if (!o) {
            // Order not imported yet (webhooks can arrive out of order): fetch it through the importer.
            await enqueue(tx, 'shopify.import_orders', { storeId: store.id, orderId: String(p.order_id) }, { brandId: store.brand_id, idempotencyKey: `import-order:${p.order_id}:${ev.id}` });
            outcome = 'processed: order import queued';
            break;
          }
          const [ord] = await tx`select o.*, (select json_agg(i) from track.order_items i where i.order_id = o.id) as items from track.orders o where o.id = ${o.id}`;
          await upsertShopifyOrder(tx, store.brand_id, store.id, {
            externalId: String(p.order_id), name: ord.order_number, customerId: ord.shopify_customer_id, firstName: ord.customer_first_name,
            email: null, phone: null, marketingConsent: null, city: ord.ship_city, province: ord.ship_province, country: ord.ship_country,
            currency: ord.currency, total: ord.total_amount, gateways: (ord.payment_gateway ?? '').split(', ').filter(Boolean),
            financialStatus: ord.financial_status, fulfillmentStatus: ord.fulfillment_status, cancelledAt: ord.cancelled_at?.toISOString?.() ?? null,
            closedAt: null, createdAt: new Date(ord.placed_at).toISOString(), updatedAt: null, items: [], fulfillments: [fulfillmentFromRest(p)],
          });
          outcome = 'processed';
          break;
        }
        case 'fulfillment_events/create':
          outcome = `processed: ${await applyShopifyFulfillmentEvent(tx, store.brand_id, p)}`;
          break;
        case 'refunds/create':
          await tx`insert into core.synchronization_logs (brand_id, integration, operation, status, message, finished_at)
                   values (${store.brand_id}, 'shopify', 'refund_event', 'succeeded', ${`Refund on order ${p.order_id}`}, now())`;
          outcome = 'processed';
          break;
        case 'app/uninstalled':
          await tx`update core.stores set status = 'disabled', last_error = 'App uninstalled' where id = ${store.id}`;
          await tx`delete from core.integration_secrets where owner_kind = 'store' and owner_id = ${store.id}`;
          outcome = 'processed';
          break;
        default:
          outcome = `ignored: topic ${ev.topic}`;
      }
    }
  } else if (String(ev.source).startsWith('courier:')) {
    outcome = await processCourierWebhook(tx, ev as never);
  }

  await tx`update core.webhook_events set status = ${outcome.startsWith('ignored') ? 'ignored' : 'processed'}, processed_at = now(), error = null where id = ${ev.id}`;
  return outcome;
}

async function processCourierWebhook(tx: Tx, ev: { id: string; brand_id: string; payload: { connectionId: string; rawBody: string; headers: Record<string, string> } }): Promise<string> {
  const { connectionId, rawBody, headers } = ev.payload;
  const [cc] = await tx`select id, provider_code, config from track.courier_connections where id = ${connectionId} and brand_id = ${ev.brand_id}`;
  const adapter = cc ? adapterFor(cc.provider_code) : null;
  if (!cc || !adapter?.parseWebhook) return 'ignored: connection cannot receive webhooks';
  const parsed = await adapter.parseWebhook({
    brandId: ev.brand_id, connectionId, config: cc.config ?? {},
    secret: async (name) => {
      const [x] = await tx`select ciphertext from core.integration_secrets where owner_kind = 'connection' and owner_id = ${connectionId} and name = ${name}`;
      return x ? decrypt(x.ciphertext) : null;
    },
  }, rawBody, new Headers(headers));
  let applied = 0, missing = 0;
  for (const e of parsed.events) {
    const [s] = await tx`select id from track.shipments where brand_id = ${ev.brand_id}
                           and tracking_number_normalized = upper(regexp_replace(${e.trackingNumber}, '\\s', '', 'g'))`;
    if (!s) { missing++; continue; }
    await tx`update track.shipments set courier_connection_id = coalesce(courier_connection_id, ${connectionId}),
               provider_code = case when provider_code in ('manual', 'shopify') then ${cc.provider_code} else provider_code end where id = ${s.id}`;
    const r = await recordEvent(tx, { brandId: ev.brand_id, shipmentId: s.id, source: 'courier_webhook', providerCode: cc.provider_code,
      providerStatus: e.providerStatus, canonicalStatus: e.canonicalStatus ?? null, description: e.description, location: e.location,
      occurredAt: e.occurredAt, estimatedDeliveryAt: e.estimatedDeliveryAt ?? null, raw: e.raw });
    if (r.applied) applied++;
  }
  await tx`update track.courier_connections set last_checked_at = now(),
             status = case when status in ('pending_verification', 'awaiting_credentials') then 'verified' else status end,
             verified_at = coalesce(verified_at, now()) where id = ${connectionId}`;
  return `processed: ${parsed.events.length} events, ${applied} applied, ${missing} unknown tracking numbers`;
}

/**
 * Worker loop. Each job runs in its own transaction; failures are retried with exponential backoff and moved
 * to the dead-letter state ('dead') after max_attempts. Runs until the time budget is used.
 */
export async function runJobs(workerId: string, budgetMs = 50_000, batch = 10): Promise<{ ran: number; failed: number; dead: number }> {
  const started = Date.now();
  let ran = 0, failed = 0, dead = 0;
  while (Date.now() - started < budgetMs) {
    const jobs = await asSystem((tx) => tx`select * from core.claim_jobs(${workerId}, ${batch})`);
    if (jobs.length === 0) break;
    for (const job of jobs) {
      const handler = HANDLERS[job.type];
      try {
        if (!handler) throw new Error(`No handler for ${job.type}`);
        const result = await asSystem((tx) => handler(tx, job.payload, job as never));
        await asSystem((tx) => tx`update core.background_jobs set status = 'succeeded', result = ${tx.json((result ?? null) as never)}, last_error = null where id = ${job.id}`);
        ran++;
      } catch (err) {
        const msg = (err as Error).message?.slice(0, 1000) ?? 'error';
        const isDead = job.attempts >= job.max_attempts;
        await asSystem(async (tx) => {
          await tx`update core.background_jobs set status = ${isDead ? 'dead' : 'queued'}, last_error = ${msg},
                     run_at = now() + make_interval(secs => ${backoffSeconds(job.attempts)}), locked_at = null, locked_by = null where id = ${job.id}`;
          if (job.type === 'webhook.process') {
            await tx`update core.webhook_events set status = 'failed', error = ${msg} where id = ${job.payload.webhookEventId}`;
          }
          if (isDead && job.type === 'notification.send') {
            await tx`update track.notification_jobs set status = 'dead' where id = ${job.payload.notificationJobId}`;
          }
          if (job.type === 'tracking.refresh' && job.brand_id && job.attempts >= 3) {
            // Rule 12: repeated courier/API failures alert administrators.
            await openException(tx, job.brand_id, job.payload.shipmentId, 'courier_api_error', 'warning', 'operations', `Tracking refresh failing: ${msg.slice(0, 160)}`, `api_error:${new Date().toISOString().slice(0, 10)}`);
            await tx`insert into track.staff_notifications (brand_id, kind, title, body, dedupe_key)
                     values (${job.brand_id}, 'integration', 'Courier tracking refresh is failing', ${msg.slice(0, 300)}, ${`api_error:${job.brand_id}:${new Date().toISOString().slice(0, 13)}`})
                     on conflict (dedupe_key) do nothing`;
          }
        });
        failed++;
        if (isDead) dead++;
      }
    }
  }
  return { ran, failed, dead };
}

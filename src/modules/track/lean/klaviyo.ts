import { digits } from '@/core/crypto';
import { STATUS_META } from '../status';
import type { LeanShop } from './config';
import { INSTA_MAP } from './insta';
import { ORDERS_BY_NAME, shopifyQuery } from './shopify';
import { leanToken } from './view';

/**
 * Courier status → Klaviyo events (lean mode, no database).
 *
 * InstaWorld has no webhooks, so a scheduled call (GitHub Actions, every 30 minutes) asks Insta for shipments
 * updated in the last window (`GET /shipments?updated_since=`, the spec's incremental sync) and sends one Klaviyo
 * event per shipment per status. Klaviyo keeps only the first event with the same `unique_id` for a profile and
 * metric, so overlapping windows and retries never send twice and no state is needed here.
 *
 * Only these statuses become events. Flows in Klaviyo decide what, if anything, is sent; this code sends no message.
 */
export const KLAVIYO_METRICS: Record<string, string> = {
  PICKED_UP: 'Shipment Picked Up',
  IN_TRANSIT: 'Shipment In Transit',
  OUT_FOR_DELIVERY: 'Shipment Out for Delivery',
  DELIVERY_ATTEMPT_FAILED: 'Shipment Delivery Failed',
  DELIVERED: 'Shipment Delivered',
};

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const instaBase = () => process.env.INSTA_API_BASE ?? 'https://one-be.instaworld.pk/merchant-api/v2';
const klaviyoBase = () => process.env.KLAVIYO_API_BASE ?? 'https://a.klaviyo.com';
export const KLAVIYO_REVISION = '2026-10-15';
const MAX_PAGES = 10;
/** A status older than this is not sent (first run, or a long outage), so customers never get stale updates. */
const MAX_AGE_MS = 24 * 3600_000;

export interface SyncResult { shop: string; scanned: number; sent: number; skipped: Record<string, number>; errors: number }

/** Pakistani mobiles to E.164 (+923XXXXXXXXX); anything else is left out rather than guessed. */
export function e164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const d = digits(String(phone));
  if (/^923\d{9}$/.test(d)) return `+${d}`;
  if (/^03\d{9}$/.test(d)) return `+92${d.slice(1)}`;
  if (/^3\d{9}$/.test(d)) return `+92${d}`;
  return null;
}

export function trackingPageUrl(s: LeanShop): string | null {
  const page = s.trackingPageUrl ?? (s.storefrontUrl ? `${s.storefrontUrl.replace(/\/$/, '')}/pages/tracking` : null);
  return page;
}

async function instaList(s: LeanShop, since: Date): Promise<J[]> {
  const rows: J[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ updated_since: since.toISOString(), limit: '100' });
    if (cursor) q.set('cursor', cursor);
    const res = await fetch(`${instaBase()}/shipments?${q}`, {
      headers: { Authorization: `Bearer ${s.instaApiKey}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`InstaWorld ${res.status}`);
    const body = (await res.json()) as J;
    rows.push(...(Array.isArray(body.data) ? body.data : []));
    cursor = body.meta?.next_cursor ?? null;
    if (!cursor) break;
  }
  return rows;
}

async function findOrder(s: LeanShop, refNo: string): Promise<J | null> {
  const name = refNo.startsWith('#') ? refNo : `#${refNo}`;
  const data = await shopifyQuery<{ orders: { nodes: J[] } }>(s, ORDERS_BY_NAME, { q: `name:${JSON.stringify(name)}` });
  return data.orders.nodes.find((o) => o.name === name) ?? null;
}

export function buildEvent(s: LeanShop, row: J, order: J): J | null {
  const code = String(row.status?.code ?? '');
  const metric = KLAVIYO_METRICS[code];
  const status = INSTA_MAP[code];
  if (!metric || !status) return null;
  const email = order.email ? String(order.email).trim().toLowerCase() : null;
  const phone = e164(order.phone) ?? e164(order.shippingAddress?.phone) ?? e164(row.consignee?.phone);
  if (!email && !phone) return null;
  const orderId = String(order.id).split('/').pop()!;
  const page = trackingPageUrl(s);
  const items = (order.lineItems?.nodes ?? []) as J[];
  return {
    data: {
      type: 'event',
      attributes: {
        unique_id: `${row.tracking_number}:${code}`,
        time: row.status_changed_at ?? undefined,
        properties: {
          order_number: order.name,
          tracking_number: row.tracking_number,
          courier: row.courier?.name ?? null,
          status,
          status_label: STATUS_META[status].label,
          tracking_url: page ? `${page}#t=${leanToken(s, orderId)}` : null,
          item_count: items.reduce((n, i) => n + (Number(i.quantity) || 0), 0),
          first_item: items[0]?.title ?? null,
          brand: s.brand || null,
          source: 'Madvert Track',
        },
        metric: { data: { type: 'metric', attributes: { name: metric } } },
        profile: {
          data: {
            type: 'profile',
            attributes: {
              ...(email ? { email } : {}),
              ...(phone ? { phone_number: phone } : {}),
              ...(order.shippingAddress?.firstName ? { first_name: order.shippingAddress.firstName } : {}),
            },
          },
        },
      },
    },
  };
}

async function sendEvent(s: LeanShop, event: J): Promise<void> {
  const res = await fetch(`${klaviyoBase()}/api/events`, {
    method: 'POST',
    headers: {
      Authorization: `Klaviyo-API-Key ${s.klaviyoPrivateKey}`, revision: KLAVIYO_REVISION,
      accept: 'application/vnd.api+json', 'content-type': 'application/vnd.api+json',
    },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status !== 202 && !res.ok) throw new Error(`Klaviyo ${res.status}`);
}

/** One run for one store. Returns counts only (no customer data), safe to log and return from the cron route. */
export async function syncInstaToKlaviyo(s: LeanShop, windowMinutes = 120, now = Date.now()): Promise<SyncResult> {
  const out: SyncResult = { shop: s.shop, scanned: 0, sent: 0, skipped: {}, errors: 0 };
  const skip = (why: string) => { out.skipped[why] = (out.skipped[why] ?? 0) + 1; };
  if (!s.instaApiKey || !s.klaviyoPrivateKey) { skip('not_configured'); return out; }
  const rows = await instaList(s, new Date(now - windowMinutes * 60_000));
  const orders = new Map<string, J | null>();
  for (const row of rows) {
    out.scanned++;
    const code = String(row.status?.code ?? '');
    if (!KLAVIYO_METRICS[code]) { skip('status_not_sent'); continue; }
    if (!row.tracking_number || !row.ref_no) { skip('no_reference'); continue; }
    const at = row.status_changed_at ? Date.parse(row.status_changed_at) : NaN;
    if (!Number.isFinite(at) || now - at > MAX_AGE_MS) { skip('too_old'); continue; }
    try {
      const ref = String(row.ref_no);
      if (!orders.has(ref)) orders.set(ref, await findOrder(s, ref));
      const order = orders.get(ref);
      if (!order) { skip('order_not_found'); continue; }
      if (order.cancelledAt) { skip('order_cancelled'); continue; }
      const event = buildEvent(s, row, order);
      if (!event) { skip('no_contact'); continue; }
      await sendEvent(s, event);
      out.sent++;
    } catch (err) {
      out.errors++;
      console.warn('[klaviyo-sync]', s.shop, (err as Error).message);
    }
  }
  return out;
}

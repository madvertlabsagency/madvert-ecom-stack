import type { Status } from '../status';
import type { LeanShop } from './config';

/**
 * InstaWorld Merchant API v2, read-only, built from InstaWorld's official OpenAPI spec
 * (docs/couriers/instaworld/openapi.yaml, supplied from the merchant portal on 20 Dec 2026).
 *
 *   GET /shipments?ref_no=…                 compact rows: tracking_number, status{code,label}, status_changed_at, courier{name}
 *   GET /shipments/{tracking_number}/events  data: [{status, status_label, occurred_at, recorded_at}], meta.current_status
 *
 * Auth: `Authorization: Bearer iw_…` (a v2 key from portal → API Access; the Shopify app's v1 location key is not accepted).
 * Limits per key: 30/min on list, 60/min on per-shipment reads. Customer lookups are on demand and cached briefly, so
 * we never poll per shipment on a timer. Any Insta failure falls back to Shopify's data: the page never breaks
 * and never shows a status Insta did not report.
 */
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const base = () => process.env.INSTA_API_BASE ?? 'https://one-be.instaworld.pk/merchant-api/v2';
const TTL_MS = 120_000;
const TIMEOUT_MS = 6_000;
const MAX_SHIPMENTS = 5;

/** InstaWorld PublicStatusCode (frozen, additive) -> canonical. CLAIM_* are merchant-internal and UNKNOWN is not shown. */
export const INSTA_MAP: Record<string, Status> = {
  BOOKING_IN_PROCESS: 'processing',
  BOOKED: 'ready_for_pickup',
  PICKED_UP: 'picked_up',
  IN_TRANSIT: 'in_transit',
  OUT_FOR_DELIVERY: 'out_for_delivery',
  DELIVERY_ATTEMPT_FAILED: 'delivery_attempted',
  ACTION_REQUIRED: 'delivery_delayed',
  ON_HOLD: 'delivery_delayed',
  DELIVERED: 'delivered',
  RTO_INITIATED: 'returning_to_origin',
  RTO_IN_TRANSIT: 'returning_to_origin',
  RTO_RECEIVED_AT_HUB: 'returning_to_origin',
  RTO_RETURNED_TO_SHIPPER: 'returned_to_origin',
  CANCELLED: 'cancelled',
};

export interface InstaEvent { status: Status; label: string | null; at: Date }
export interface InstaTracking { trackingNumber: string; courier: string | null; events: InstaEvent[]; refNo: string | null }

const cache = new Map<string, { at: number; value: unknown }>();
function cached<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  return undefined;
}
function store(key: string, value: unknown) { cache.set(key, { at: Date.now(), value }); if (cache.size > 5000) cache.clear(); }
export const clearInstaCache = () => cache.clear();

async function get(shop: LeanShop, path: string): Promise<J | null> {
  const res = await fetch(`${base()}${path}`, {
    headers: { Authorization: `Bearer ${shop.instaApiKey}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`InstaWorld ${res.status}`);
  return (await res.json()) as J;
}

function eventsFrom(rows: J[], current: J | null, currentAt: string | null): InstaEvent[] {
  const out: InstaEvent[] = [];
  for (const e of rows) {
    const s = INSTA_MAP[String(e.status)];
    const when = e.occurred_at ?? e.recorded_at;
    if (!s || !when) continue;
    out.push({ status: s, label: e.status_label ? String(e.status_label) : null, at: new Date(when) });
  }
  // A shipment can have a current status before any history row exists; show it only when Insta gave its time.
  if (!out.length && current && currentAt && INSTA_MAP[String(current.code)]) {
    out.push({ status: INSTA_MAP[String(current.code)]!, label: current.label ? String(current.label) : null, at: new Date(currentAt) });
  }
  return out;
}

async function track(shop: LeanShop, tn: string, row: J | null): Promise<InstaTracking | null> {
  const key = `ev:${shop.shop}:${tn}`;
  const hit = cached<InstaTracking | null>(key);
  if (hit !== undefined) return hit;
  const body = await get(shop, `/shipments/${encodeURIComponent(tn)}/events`);
  const value = body ? {
    trackingNumber: tn, courier: row?.courier?.name ?? null, refNo: row?.ref_no ?? null,
    events: eventsFrom(Array.isArray(body.data) ? body.data : [], body.meta?.current_status ?? row?.status ?? null, row?.status_changed_at ?? null),
  } : null;
  store(key, value);
  return value;
}

async function byRef(shop: LeanShop, orderName: string): Promise<J[]> {
  const key = `ref:${shop.shop}:${orderName}`;
  const hit = cached<J[]>(key);
  if (hit) return hit;
  const candidates = [...new Set([orderName, orderName.replace(/^#/, '')])];
  let rows: J[] = [];
  for (const ref of candidates) {
    const body = await get(shop, `/shipments?ref_no=${encodeURIComponent(ref)}&limit=${MAX_SHIPMENTS}`);
    rows = (Array.isArray(body?.data) ? body!.data : []).filter((r: J) => r?.tracking_number);
    if (rows.length) break;
  }
  store(key, rows);
  return rows;
}

/**
 * Insta tracking for one order, keyed by tracking number. Uses the tracking numbers already on the Shopify
 * fulfillments when there are any (cheap per-shipment reads); otherwise finds the order's shipments by its
 * order number. Returns an empty map when no key is set or Insta is unavailable.
 */
export async function instaForOrder(shop: LeanShop, orderName: string, shopifyTrackingNumbers: string[]): Promise<Map<string, InstaTracking>> {
  const out = new Map<string, InstaTracking>();
  if (!shop.instaApiKey) return out;
  try {
    const rows = shopifyTrackingNumbers.length ? [] : await byRef(shop, orderName);
    const targets: { tn: string; row: J | null }[] = shopifyTrackingNumbers.length
      ? shopifyTrackingNumbers.slice(0, MAX_SHIPMENTS).map((tn) => ({ tn, row: null }))
      : rows.slice(0, MAX_SHIPMENTS).map((r) => ({ tn: String(r.tracking_number), row: r }));
    const results = await Promise.all(targets.map((t) => track(shop, t.tn, t.row)));
    for (const r of results) if (r) out.set(r.trackingNumber, r);
  } catch (err) {
    console.warn('[track] InstaWorld unavailable, using Shopify data:', (err as Error).message);
  }
  return out;
}

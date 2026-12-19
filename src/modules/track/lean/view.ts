import { z } from 'zod';
import { digits, normalizeEmail, openCompact, sealCompact, sha256 } from '@/core/crypto';
import { PROGRESS_STEPS, STATUS_META, decide, type Status } from '../status';
import type { PublicOrderView, PublicShipment, LookupOutcome } from '../public';
import type { LeanShop } from './config';
import { ORDERS_BY_NAME, ORDER_BY_ID, shopifyQuery } from './shopify';

/**
 * Lean mode: build the customer view straight from Shopify on every request. Nothing is stored.
 * Status comes only from what Shopify holds: fulfillments, tracking numbers and the fulfillment events a courier
 * app (e.g. Insta World's) writes. No event or ETA is ever invented.
 */
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Shopify FulfillmentEventStatus / FulfillmentDisplayStatus -> canonical. Anything else is ignored, not guessed. */
const MAP: Record<string, Status> = {
  CONFIRMED: 'confirmed', SUBMITTED: 'processing', LABEL_PURCHASED: 'packed', LABEL_PRINTED: 'packed',
  READY_FOR_PICKUP: 'ready_for_pickup', CARRIER_PICKED_UP: 'picked_up', PICKED_UP: 'picked_up', IN_TRANSIT: 'in_transit',
  OUT_FOR_DELIVERY: 'out_for_delivery', ATTEMPTED_DELIVERY: 'delivery_attempted', DELAYED: 'delivery_delayed',
  DELIVERED: 'delivered', FAILURE: 'delivery_attempted', NOT_DELIVERED: 'delivery_attempted', CANCELED: 'cancelled',
};
const STALE_HOURS = 48;
const gidTail = (v: unknown) => (v ? String(v).replace(/^gid:\/\/shopify\/\w+\//, '') : null);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function shipmentFrom(f: J, index: number): PublicShipment {
  const tracking = (f.trackingInfo ?? []).find((t: J) => t?.number) ?? null;
  const raw: { status: Status; at: Date; description: string | null; location: string | null }[] = [];
  // Shopify fulfillment = the order was handed to the courier app / booked. With a tracking number it is a booked consignment.
  raw.push({ status: tracking ? 'ready_for_pickup' : 'packed', at: new Date(f.createdAt), description: tracking ? 'Booked with courier' : 'Packed', location: null });
  let eta: { date: string; source: 'courier' } | null = null;
  for (const e of f.events?.nodes ?? []) {
    const s = MAP[String(e.status)];
    if (!s) continue;
    raw.push({ status: s, at: new Date(e.happenedAt), description: e.message || null, location: [e.city, e.province].filter(Boolean).join(', ') || null });
    if (e.estimatedDeliveryAt) eta = { date: new Date(e.estimatedDeliveryAt).toISOString(), source: 'courier' };
  }
  const evDisplay = MAP[String(f.displayStatus)];
  if (evDisplay && !(f.events?.nodes ?? []).length && evDisplay !== 'confirmed') {
    raw.push({ status: evDisplay, at: new Date(f.updatedAt ?? f.createdAt), description: null, location: null });
  }
  if (f.status === 'CANCELLED') raw.push({ status: 'cancelled', at: new Date(f.updatedAt ?? f.createdAt), description: null, location: null });
  raw.sort((a, b) => a.at.getTime() - b.at.getTime());

  let cur: { status: Status; at: Date } = { status: 'order_placed', at: new Date(0) };
  for (const e of raw) if (decide(cur, { status: e.status, at: e.at }).apply) cur = { status: e.status, at: new Date(Math.max(cur.at.getTime(), e.at.getTime())) };
  const meta = STATUS_META[cur.status];
  const last = raw.length ? raw[raw.length - 1]!.at : new Date(f.updatedAt ?? f.createdAt);
  const dispatched = raw.some((e) => STATUS_META[e.status].stage >= 3);
  const estimated = eta ?? (f.estimatedDeliveryAt ? { date: new Date(f.estimatedDeliveryAt).toISOString(), source: 'shopify' as const } : null);
  return {
    ref: `P${index + 1}`, status: cur.status, label: meta.label, stage: meta.stage, isException: Boolean(meta.exception), isTerminal: Boolean(meta.terminal),
    courier: tracking?.company ?? null, trackingNumber: tracking?.number ?? null,
    courierTrackingUrl: tracking?.url && /^https:\/\//.test(tracking.url) ? tracking.url : null,
    estimatedDelivery: estimated && !meta.terminal ? estimated : null,
    lastUpdated: last.toISOString(),
    stale: dispatched && !meta.terminal && Date.now() - last.getTime() > STALE_HOURS * 3600_000,
    events: raw.slice().reverse().map((e) => ({ status: e.status, label: STATUS_META[e.status].label, description: e.description, location: e.location, at: e.at.toISOString() })),
  };
}

export function viewFromOrder(shop: LeanShop, o: J, token: string): PublicOrderView {
  return {
    brand: { name: shop.brand, supportEmail: shop.supportEmail ?? null, supportPhone: shop.supportPhone ?? null, supportWhatsapp: shop.supportWhatsapp ?? null,
      supportUrl: shop.supportUrl ?? null, storefrontUrl: shop.storefrontUrl ?? null, returnPolicyUrl: null, shippingPolicyUrl: null, showPoweredBy: false },
    theme: {},
    order: { number: String(o.name), placedAt: new Date(o.createdAt).toISOString(), status: o.cancelledAt ? 'cancelled' : 'open', firstName: o.shippingAddress?.firstName ?? o.customer?.firstName ?? null },
    items: (o.lineItems?.nodes ?? []).map((li: J) => ({ title: String(li.title), variant: li.variantTitle ?? null, quantity: Number(li.quantity ?? 1), productId: gidTail(li.product?.id), image: li.image?.url ?? null })),
    shipments: (o.fulfillments ?? []).filter((f: J) => f.status !== 'CANCELLED' || (f.trackingInfo ?? []).length).map((f: J, i: number) => shipmentFrom(f, i)),
    steps: PROGRESS_STEPS, token, generatedAt: new Date().toISOString(),
  };
}

// ── Secure links: the token is an encrypted, expiring pointer to one order of one store. ──────────────────
const LINK_DAYS = 180;
const shopTag = (shop: string) => sha256(shop).slice(0, 10);
export function leanToken(shop: string, orderId: string, now = Date.now()): string {
  return sealCompact(`${orderId}|${shopTag(shop)}|${Math.floor(now / 86400_000) + LINK_DAYS}`);
}
export function readLeanToken(shop: string, token: string, now = Date.now()): string | null {
  if (!/^[A-Za-z0-9_-]{40,128}$/.test(token)) return null;
  const plain = openCompact(token);
  if (!plain) return null;
  const [orderId, tag, expDay] = plain.split('|');
  if (!orderId || tag !== shopTag(shop) || Number(expDay) < Math.floor(now / 86400_000)) return null;
  return /^\d+$/.test(orderId) ? orderId : null;
}

// ── Rate limits (per server instance; Shopify's App Proxy fronts every request). ──────────────────────────
const hits = new Map<string, { n: number; reset: number }>();
export function allowLocal(key: string, windowSec: number, max: number, now = Date.now()): boolean {
  const h = hits.get(key);
  if (!h || h.reset <= now) { hits.set(key, { n: 1, reset: now + windowSec * 1000 }); if (hits.size > 20_000) hits.clear(); return true; }
  h.n += 1;
  return h.n <= max;
}

const Input = z.object({ order: z.string().trim().min(1).max(30), contact: z.string().trim().min(4).max(120) });

export function contactMatches(o: J, contact: string): boolean {
  if (contact.includes('@')) return Boolean(o.email) && normalizeEmail(String(o.email)) === normalizeEmail(contact);
  const want = digits(contact).slice(-10);
  if (want.length < 10) return false;
  return [o.phone, o.shippingAddress?.phone].some((p) => p && digits(String(p)).slice(-10) === want);
}

export async function leanLookup(shop: LeanShop, input: unknown, ip: string | null, loggedInCustomerId: string | null): Promise<LookupOutcome> {
  const p = Input.safeParse(input);
  if (!p.success) return { ok: false, error: 'invalid' };
  const key = norm(p.data.order);
  if (!key) return { ok: false, error: 'invalid' };
  if (!allowLocal(`ip:${shop.shop}:${ip ?? 'shared'}`, 900, ip ? 8 : 300)) return { ok: false, error: 'rate_limited' };
  if (!allowLocal(`order:${shop.shop}:${key}`, 3600, 5)) return { ok: false, error: 'rate_limited' };
  const isEmail = p.data.contact.includes('@');
  if (!isEmail && digits(p.data.contact).length < 10) return { ok: false, error: 'invalid' };

  const typed = p.data.order.trim().replace(/[^A-Za-z0-9#-]/g, '');
  const q = [...new Set([typed, typed.startsWith('#') ? typed.slice(1) : `#${typed}`])].map((n) => `name:"${n}"`).join(' OR ');
  const data = await shopifyQuery<{ orders: { nodes: J[] } }>(shop, ORDERS_BY_NAME, { q });
  const match = data.orders.nodes.find((o) => norm(String(o.name)) === key &&
    ((loggedInCustomerId && gidTail(o.customer?.id) === loggedInCustomerId) || contactMatches(o, p.data.contact)));
  if (!match) return { ok: false, error: 'not_found' };
  const orderId = gidTail(match.id)!;
  return { ok: true, view: viewFromOrder(shop, match, leanToken(shop.shop, orderId)) };
}

export async function leanView(shop: LeanShop, token: string, ip: string | null): Promise<LookupOutcome> {
  if (!allowLocal(`token:${shop.shop}:${ip ?? 'shared'}`, 300, ip ? 60 : 1500)) return { ok: false, error: 'rate_limited' };
  const orderId = readLeanToken(shop.shop, token);
  if (!orderId) return { ok: false, error: 'not_found' };
  const data = await shopifyQuery<{ order: J | null }>(shop, ORDER_BY_ID, { id: `gid://shopify/Order/${orderId}` });
  if (!data.order) return { ok: false, error: 'not_found' };
  return { ok: true, view: viewFromOrder(shop, data.order, token) };
}

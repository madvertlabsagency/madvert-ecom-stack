import { z } from 'zod';
import type { Tx } from '@/core/db';
import { allow } from '@/core/rate-limit';
import { digits, emailHash, phoneHash, sha256 } from '@/core/crypto';
import { audit } from '@/core/audit';
import { PROGRESS_STEPS, STATUS_META, isStatus, type Status } from './status';
import { ensureOrderToken, resolveToken } from './tokens';
import { publishedTheme } from './theme';

/**
 * Customer-facing data. Built from an allow-list: no address, phone, email, payment details, internal notes,
 * staff names, raw courier payloads or other customers' data ever leave this function.
 */
export interface PublicEvent { status: string; label: string; description: string | null; location: string | null; at: string }
export interface PublicShipment {
  ref: string; status: string; label: string; stage: number; isException: boolean; isTerminal: boolean;
  courier: string | null; trackingNumber: string | null; courierTrackingUrl: string | null;
  estimatedDelivery: { date: string; source: 'courier' | 'shopify' } | null;
  lastUpdated: string; stale: boolean; events: PublicEvent[];
}
export interface PublicOrderView {
  brand: { name: string; supportEmail: string | null; supportPhone: string | null; supportWhatsapp: string | null; supportUrl: string | null;
           storefrontUrl: string | null; returnPolicyUrl: string | null; shippingPolicyUrl: string | null; showPoweredBy: boolean };
  theme: Record<string, unknown>;
  order: { number: string; placedAt: string; status: string; firstName: string | null } | null;
  items: { title: string; variant: string | null; quantity: number; productId: string | null; image: string | null }[];
  shipments: PublicShipment[];
  steps: typeof PROGRESS_STEPS;
  token: string;
  generatedAt: string;
}

const STALE_HOURS = 48;

export async function buildPublicView(tx: Tx, brandId: string, ref: { orderId: string | null; shipmentId: string | null }, token: string): Promise<PublicOrderView | null> {
  const [b] = await tx`select name, support_email, support_phone, support_whatsapp, support_url, storefront_url, return_policy_url,
                              shipping_policy_url, show_powered_by from core.brands where id = ${brandId}`;
  if (!b) return null;
  const order = ref.orderId
    ? (await tx`select order_number, placed_at, order_status, customer_first_name from track.orders where id = ${ref.orderId} and brand_id = ${brandId}`)[0]
    : null;
  const ships = ref.orderId
    ? await tx`select * from track.shipments where order_id = ${ref.orderId} and brand_id = ${brandId} order by created_at, tracking_number nulls last, id`
    : await tx`select * from track.shipments where id = ${ref.shipmentId} and brand_id = ${brandId}`;
  if (!order && ships.length === 0) return null;
  const items = ref.orderId
    ? await tx`select title, variant_title, quantity, product_id, image_url from track.order_items where order_id = ${ref.orderId} order by title`
    : [];

  const shipments: PublicShipment[] = [];
  for (const [i, s] of ships.entries()) {
    const evs = await tx`select canonical_status, description, location, occurred_at from track.shipment_events
                          where shipment_id = ${s.id} and canonical_status <> 'unknown'
                          order by occurred_at desc, recorded_at desc limit 60`;
    const status = (isStatus(s.current_status) ? s.current_status : 'unknown') as Status;
    const meta = STATUS_META[status];
    const lastCourier = s.last_courier_update_at ? new Date(s.last_courier_update_at) : null;
    const lastUpdated = new Date(Math.max(new Date(s.current_status_at).getTime(), lastCourier?.getTime() ?? 0));
    shipments.push({
      ref: `P${i + 1}`,
      status, label: meta.label, stage: meta.stage, isException: Boolean(meta.exception), isTerminal: Boolean(meta.terminal),
      courier: s.courier_name ?? null,
      trackingNumber: s.dispatched_at || s.tracking_number ? s.tracking_number : null,
      courierTrackingUrl: s.courier_tracking_url && /^https:\/\//.test(s.courier_tracking_url) ? s.courier_tracking_url : null,
      estimatedDelivery: s.estimated_delivery_at && s.estimated_delivery_source && !meta.terminal
        ? { date: new Date(s.estimated_delivery_at).toISOString(), source: s.estimated_delivery_source } : null,
      lastUpdated: lastUpdated.toISOString(),
      stale: Boolean(s.dispatched_at) && !meta.terminal && Date.now() - lastUpdated.getTime() > STALE_HOURS * 3600_000,
      events: evs.map((e) => ({
        status: e.canonical_status, label: STATUS_META[e.canonical_status as Status]?.label ?? e.canonical_status,
        description: e.description, location: e.location, at: new Date(e.occurred_at).toISOString(),
      })),
    });
  }

  return {
    brand: { name: b.name, supportEmail: b.support_email, supportPhone: b.support_phone, supportWhatsapp: b.support_whatsapp, supportUrl: b.support_url,
      storefrontUrl: b.storefront_url, returnPolicyUrl: b.return_policy_url, shippingPolicyUrl: b.shipping_policy_url, showPoweredBy: b.show_powered_by },
    theme: await publishedTheme(tx, brandId),
    order: order ? { number: order.order_number, placedAt: new Date(order.placed_at).toISOString(), status: order.order_status, firstName: order.customer_first_name } : null,
    items: items.map((it) => ({ title: it.title, variant: it.variant_title, quantity: it.quantity, productId: it.product_id, image: it.image_url })),
    shipments, steps: PROGRESS_STEPS, token, generatedAt: new Date().toISOString(),
  };
}

export const LookupInput = z.object({
  order: z.string().trim().min(1).max(30),
  contact: z.string().trim().min(4).max(120),
});

export type LookupOutcome =
  | { ok: true; view: PublicOrderView }
  | { ok: false; error: 'invalid' | 'not_found' | 'rate_limited' };

/**
 * Order number + verified email or phone. The order number alone is never enough.
 * The per-IP limit falls back to a shared ceiling of 300 when Shopify does not pass the shopper's IP.
 * Phone verification compares a hash of the last 10 digits, so the full mobile number is needed. Rate limits: 8 tries per IP per 15 minutes, 5 per order number per hour.
 * Same "not found" answer for wrong order and wrong contact so order numbers can't be enumerated.
 */
export async function lookupOrder(tx: Tx, brandId: string, input: unknown, ip: string | null, loggedInCustomerId: string | null): Promise<LookupOutcome> {
  const p = LookupInput.safeParse(input);
  if (!p.success) return { ok: false, error: 'invalid' };
  const orderKey = p.data.order.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!(await allow(tx, `lookup:ip:${brandId}:${ip ? sha256(ip) : 'shared'}`, 900, ip ? 8 : 300))) return { ok: false, error: 'rate_limited' };
  if (!(await allow(tx, `lookup:order:${brandId}:${orderKey}`, 3600, 5))) return { ok: false, error: 'rate_limited' };

  const contact = p.data.contact;
  const isEmail = contact.includes('@');
  const phoneDigits = digits(contact);
  if (!isEmail && phoneDigits.length < 10) return { ok: false, error: 'invalid' };

  const candidates = await tx`select id, email_hash, phone_hash, shopify_customer_id from track.orders
                               where brand_id = ${brandId} and order_number_normalized = ${orderKey} and is_demo = false
                               order by placed_at desc limit 3`;
  const match = candidates.find((o) =>
    (loggedInCustomerId && o.shopify_customer_id === loggedInCustomerId) ||
    (isEmail ? o.email_hash && o.email_hash === emailHash(contact) : o.phone_hash && o.phone_hash === phoneHash(phoneDigits)));
  if (!match) {
    await audit(tx, { brandId, actorKind: 'customer', action: 'tracking.lookup_failed', details: { order: orderKey.slice(0, 2) + '***' } });
    return { ok: false, error: 'not_found' };
  }
  const token = await ensureOrderToken(tx, brandId, match.id);
  const view = await buildPublicView(tx, brandId, { orderId: match.id, shipmentId: null }, token);
  return view ? { ok: true, view } : { ok: false, error: 'not_found' };
}

export async function viewByToken(tx: Tx, brandId: string, token: string, ip: string | null): Promise<LookupOutcome> {
  if (!(await allow(tx, `token:ip:${brandId}:${ip ? sha256(ip) : 'shared'}`, 300, ip ? 60 : 1500))) return { ok: false, error: 'rate_limited' };
  const ref = await resolveToken(tx, brandId, token);
  if (!ref) return { ok: false, error: 'not_found' };
  const view = await buildPublicView(tx, brandId, ref, token);
  return view ? { ok: true, view } : { ok: false, error: 'not_found' };
}

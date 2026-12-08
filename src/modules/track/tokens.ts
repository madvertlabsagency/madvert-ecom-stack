import type { Tx } from '@/core/db';
import { decrypt, encrypt, newToken, sha256 } from '@/core/crypto';

/**
 * Secure tracking links. One active opaque token per order (covers every parcel in it).
 * The database keeps sha256(token) for lookup and an AES-GCM copy so the server can rebuild the link
 * for notifications and Shopify write-back. Tokens expire 120 days after the order's last terminal event.
 */
export async function ensureOrderToken(tx: Tx, brandId: string, orderId: string): Promise<string> {
  const [existing] = await tx`
    select token_ciphertext from track.tracking_tokens
     where order_id = ${orderId} and brand_id = ${brandId} and revoked_at is null
       and (expires_at is null or expires_at > now())`;
  if (existing) return decrypt(existing.token_ciphertext);
  await tx`update track.tracking_tokens set revoked_at = now() where order_id = ${orderId} and revoked_at is null`;
  const token = newToken();
  await tx`insert into track.tracking_tokens (brand_id, order_id, token_hash, token_ciphertext)
           values (${brandId}, ${orderId}, ${sha256(token)}, ${encrypt(token)})`;
  return token;
}

/** For shipments created without an order (manual entry with no order reference). */
export async function ensureShipmentToken(tx: Tx, brandId: string, shipmentId: string): Promise<string> {
  const [existing] = await tx`
    select token_ciphertext from track.tracking_tokens
     where shipment_id = ${shipmentId} and order_id is null and brand_id = ${brandId} and revoked_at is null
       and (expires_at is null or expires_at > now())`;
  if (existing) return decrypt(existing.token_ciphertext);
  const token = newToken();
  await tx`insert into track.tracking_tokens (brand_id, shipment_id, token_hash, token_ciphertext)
           values (${brandId}, ${shipmentId}, ${sha256(token)}, ${encrypt(token)})`;
  return token;
}

export async function revokeOrderTokens(tx: Tx, brandId: string, orderId: string): Promise<void> {
  await tx`update track.tracking_tokens set revoked_at = now() where brand_id = ${brandId} and order_id = ${orderId} and revoked_at is null`;
}

export interface ResolvedToken { brandId: string; orderId: string | null; shipmentId: string | null }

export async function resolveToken(tx: Tx, brandId: string, token: string): Promise<ResolvedToken | null> {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const [row] = await tx`
    update track.tracking_tokens set last_used_at = now(), use_count = use_count + 1
     where token_hash = ${sha256(token)} and brand_id = ${brandId} and revoked_at is null
       and (expires_at is null or expires_at > now())
     returning brand_id, order_id, shipment_id`;
  return row ? { brandId: row.brand_id, orderId: row.order_id, shipmentId: row.shipment_id } : null;
}

/**
 * Branded link. The token sits in the URL fragment, which browsers never send to servers or in Referer
 * headers; the theme moves it to sessionStorage and strips it before analytics scripts load.
 */
export function trackingUrl(trackingPageUrl: string, token: string): string {
  const base = trackingPageUrl.replace(/#.*$/, '');
  return `${base}#t=${token}`;
}

/** Set expiry once every shipment of the order is terminal (called after status changes). */
export async function refreshTokenExpiry(tx: Tx, orderId: string, days = 120): Promise<void> {
  await tx`
    update track.tracking_tokens t set expires_at = case
      when not exists (select 1 from track.shipments s join track.shipment_statuses st on st.code = s.current_status
                        where s.order_id = ${orderId} and not st.is_terminal)
       and exists (select 1 from track.shipments s where s.order_id = ${orderId})
      then now() + make_interval(days => ${days}) else null end
    where t.order_id = ${orderId} and t.revoked_at is null`;
}

import { hmacSha256, safeEqual } from '@/core/crypto';

/** Webhooks: base64 HMAC-SHA256 of the raw body with the app's client secret (X-Shopify-Hmac-Sha256). */
export function verifyWebhook(rawBody: string | Buffer, hmacHeader: string | null, secret: string): boolean {
  if (!hmacHeader || !secret) return false;
  return safeEqual(hmacSha256(secret, rawBody, 'base64'), hmacHeader);
}

/**
 * App Proxy: hex HMAC-SHA256 over the query parameters except `signature`, each as key=value (repeated keys
 * joined with ","), sorted, concatenated with no separator. Requests older than maxAgeSeconds are rejected.
 */
export function verifyProxySignature(search: URLSearchParams, secret: string, maxAgeSeconds = 300, now = Date.now()): boolean {
  const signature = search.get('signature');
  if (!signature || !secret) return false;
  const grouped = new Map<string, string[]>();
  for (const [k, v] of search.entries()) {
    if (k === 'signature') continue;
    grouped.set(k, [...(grouped.get(k) ?? []), v]);
  }
  const message = [...grouped.entries()].map(([k, vs]) => `${k}=${vs.join(',')}`).sort().join('');
  if (!safeEqual(hmacSha256(secret, message, 'hex'), signature)) return false;
  const t = Number(search.get('timestamp'));
  return Number.isFinite(t) && Math.abs(now / 1000 - t) <= maxAgeSeconds;
}

export function signProxyQuery(params: Record<string, string>, secret: string): URLSearchParams {
  const message = Object.entries(params).map(([k, v]) => `${k}=${v}`).sort().join('');
  const q = new URLSearchParams(params);
  q.set('signature', hmacSha256(secret, message, 'hex'));
  return q;
}

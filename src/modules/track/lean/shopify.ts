import type { LeanShop } from './config';

/** Stateless Admin API access for lean mode: client-credentials token kept in memory until 5 minutes before expiry. */
const tokens = new Map<string, { token: string; until: number }>();
const base = (shop: string) => process.env.SHOPIFY_API_BASE_OVERRIDE ?? `https://${shop}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class LeanShopifyError extends Error {}

async function token(s: LeanShop, force = false): Promise<string> {
  const hit = tokens.get(s.shop);
  if (!force && hit && hit.until > Date.now()) return hit.token;
  const res = await fetch(`${base(s.shop)}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: s.clientId, client_secret: s.clientSecret }),
  });
  if (!res.ok) throw new LeanShopifyError(`Shopify token request failed (${res.status})`);
  const b = (await res.json()) as { access_token: string; expires_in?: number };
  tokens.set(s.shop, { token: b.access_token, until: Date.now() + ((b.expires_in ?? 86399) - 300) * 1000 });
  return b.access_token;
}

/**
 * `write: true` never repeats a call whose outcome is unknown (5xx): Shopify may already have done it, and a repeat
 * could create a second order. Rejections that happen before execution (401, 429, THROTTLED) are still retried.
 */
export async function shopifyQuery<T>(s: LeanShop, query: string, variables: Record<string, unknown>, opts: { write?: boolean } = {}): Promise<T> {
  let t = await token(s);
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(`${base(s.shop)}/admin/api/${s.apiVersion}/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': t }, body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401 && attempt === 1) { t = await token(s, true); continue; }
    if (res.status === 429 || (res.status >= 500 && !opts.write)) { await sleep(500 * 2 ** attempt); continue; }
    if (!res.ok) throw new LeanShopifyError(`Shopify Admin API ${res.status}`);
    const body = (await res.json()) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
    if (body.errors?.some((e) => e.extensions?.code === 'THROTTLED')) { await sleep(1000 * attempt); continue; }
    if (body.errors?.length) throw new LeanShopifyError(body.errors.map((e) => e.message).join('; '));
    return body.data as T;
  }
  throw new LeanShopifyError('Shopify Admin API kept throttling');
}

// Only read_orders is needed: Order.customer needs read_customers and LineItem.product needs read_products.
const ORDER = `
  id name createdAt cancelledAt email phone
  shippingAddress { firstName phone }
  lineItems(first: 50) { nodes { title variantTitle quantity image { url } } }
  fulfillments(first: 20) {
    id name status displayStatus createdAt updatedAt estimatedDeliveryAt
    trackingInfo(first: 10) { company number url }
    events(first: 100, sortKey: HAPPENED_AT) { nodes { status message happenedAt city province estimatedDeliveryAt } }
  }`;

export const ORDERS_BY_NAME = `query($q: String!) { orders(first: 5, query: $q, sortKey: CREATED_AT, reverse: true) { nodes { ${ORDER} } } }`;
export const ORDER_BY_ID = `query($id: ID!) { order(id: $id) { ${ORDER} } }`;

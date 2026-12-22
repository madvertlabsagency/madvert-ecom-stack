import type { Tx } from '@/core/db';
import { decrypt, encrypt } from '@/core/crypto';

/**
 * Shopify Admin GraphQL client for stores in our own Shopify organization, using the Dev Dashboard
 * client credentials grant (tokens live ~24h; cached encrypted and renewed 5 minutes before expiry).
 * External merchant stores will use the authorization code grant instead (auth_mode = 'authorization_code').
 */
export interface StoreRow { id: string; brand_id: string; shop_domain: string; api_version: string; auth_mode: string }

export class ShopifyError extends Error {
  constructor(message: string, public readonly status?: number, public readonly retryable = false) { super(message); }
}

/** App credentials: the store's own (saved encrypted on the Connections page) or the server-wide ones. */
async function cfg(tx: Tx, storeId: string) {
  const rows = await tx`select name, ciphertext from core.integration_secrets where owner_kind = 'store' and owner_id = ${storeId} and name in ('client_id', 'client_secret')`;
  const own = Object.fromEntries(rows.map((r) => [r.name, decrypt(r.ciphertext)]));
  const id = own.client_id ?? process.env.SHOPIFY_CLIENT_ID;
  const secret = own.client_secret ?? process.env.SHOPIFY_CLIENT_SECRET;
  if (!id || !secret) throw new ShopifyError('Add the Shopify Client ID and Client secret on the Connections page first');
  return { id, secret };
}
const base = (shop: string) => process.env.SHOPIFY_API_BASE_OVERRIDE ?? `https://${shop}`;

export async function getAccessToken(tx: Tx, store: StoreRow, force = false): Promise<string> {
  if (!force) {
    const [s] = await tx`select ciphertext from core.integration_secrets
                          where owner_kind = 'store' and owner_id = ${store.id} and name = 'admin_access_token'
                            and (expires_at is null or expires_at > now() + interval '5 minutes')`;
    if (s) return decrypt(s.ciphertext);
  }
  if (store.auth_mode !== 'client_credentials') throw new ShopifyError('Store needs to be re-authorized (authorization code grant)');
  const { id, secret } = await cfg(tx, store.id);
  const res = await fetch(`${base(store.shop_domain)}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new ShopifyError(`Token request failed (${res.status}): ${text.slice(0, 300)}`, res.status, res.status >= 500);
  }
  const body = (await res.json()) as { access_token: string; scope?: string; expires_in?: number };
  const expires = new Date(Date.now() + (body.expires_in ?? 86399) * 1000);
  await tx`insert into core.integration_secrets (brand_id, owner_kind, owner_id, name, ciphertext, expires_at)
           values (${store.brand_id}, 'store', ${store.id}, 'admin_access_token', ${encrypt(body.access_token)}, ${expires})
           on conflict (owner_kind, owner_id, name) do update set ciphertext = excluded.ciphertext, expires_at = excluded.expires_at, rotated_at = now()`;
  if (body.scope) await tx`update core.stores set granted_scopes = ${body.scope.split(',').map((s) => s.trim())} where id = ${store.id}`;
  return body.access_token;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** GraphQL call with throttle-aware retries (THROTTLED errors, 429 and 5xx) and one token refresh on 401. */
export async function graphql<T = any>(tx: Tx, store: StoreRow, query: string, variables: Record<string, unknown> = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let token = await getAccessToken(tx, store);
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch(`${base(store.shop_domain)}/admin/api/${store.api_version}/graphql.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401 && attempt === 1) { token = await getAccessToken(tx, store, true); continue; }
    if (res.status === 429 || res.status >= 500) {
      await sleep(Math.min(1000 * 2 ** attempt, 8000) + Number(res.headers.get('Retry-After') ?? 0) * 1000);
      continue;
    }
    if (!res.ok) throw new ShopifyError(`Admin API ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const body = (await res.json()) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[]; extensions?: { cost?: { throttleStatus?: { currentlyAvailable: number; restoreRate: number } } } };
    if (body.errors?.some((e) => e.extensions?.code === 'THROTTLED')) {
      const t = body.extensions?.cost?.throttleStatus;
      await sleep(t ? Math.ceil((200 - t.currentlyAvailable) / Math.max(t.restoreRate, 1)) * 1000 : 2000);
      continue;
    }
    if (body.errors?.length) throw new ShopifyError(body.errors.map((e) => e.message).join('; '));
    return body.data as T;
  }
  throw new ShopifyError('Admin API kept throttling or failing after 5 attempts', 429, true);
}

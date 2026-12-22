/**
 * One place to connect the outside services the apps share: Shopify (orders), InstaWorld (parcels) and Klaviyo (email).
 * A person pastes a key once; it is tested with a real authenticated request, stored encrypted in
 * core.integration_secrets and never shown again. A key that fails the test is not saved, so a working connection
 * is never replaced by a broken one. All three connections only read.
 */
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { decrypt, encrypt } from '@/core/crypto';
import { queueImports } from '@/modules/track/automations/engine';
import { instaworldAdapter } from '@/modules/track/couriers/instaworld';
import { KLAVIYO_REVISION } from '@/modules/track/lean/klaviyo';
import { verifyStore } from '@/modules/track/shopify/importer';

/** Names the InstaWorld app writes as tracking company on Shopify fulfillments. */
const INSTA_COMPANY_NAMES = ['InstaLogistics', 'Insta Logistics', 'InstaWorld', 'Insta World'];

async function saveSecret(tx: Tx, brandId: string, owner: 'store' | 'connection', ownerId: string, name: string, value: string) {
  await tx`insert into core.integration_secrets (brand_id, owner_kind, owner_id, name, ciphertext) values (${brandId}, ${owner}, ${ownerId}, ${name}, ${encrypt(value)})
           on conflict (owner_kind, owner_id, name) do update set ciphertext = excluded.ciphertext, expires_at = null, rotated_at = now()`;
}
const dropSecrets = (tx: Tx, brandId: string, owner: 'store' | 'connection', ownerId: string) =>
  tx`delete from core.integration_secrets where brand_id = ${brandId} and owner_kind = ${owner} and owner_id = ${ownerId}`;

export async function connectShopify(tx: Tx, brandId: string, i: { shop: string; clientId: string; clientSecret: string }): Promise<string> {
  const shop = i.shop.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw new Error('Use the store’s .myshopify.com address');
  if (!i.clientId.trim() || !i.clientSecret.trim()) throw new Error('Paste both the Client ID and the Client secret');
  let [st] = await tx`select id, brand_id from core.stores where shop_domain = ${shop}`;
  if (st && st.brand_id !== brandId) throw new Error('This store is already connected to another brand');
  if (!st) {
    [st] = await tx`insert into core.stores (brand_id, shop_domain) values (${brandId}, ${shop}) returning id`;
    await tx`insert into core.brand_domains (brand_id, hostname, purpose) values (${brandId}, ${shop}, 'myshopify') on conflict (hostname) do nothing`;
  }
  await tx`delete from core.integration_secrets where owner_kind = 'store' and owner_id = ${st!.id} and name = 'admin_access_token'`;
  await saveSecret(tx, brandId, 'store', st!.id, 'client_id', i.clientId.trim());
  await saveSecret(tx, brandId, 'store', st!.id, 'client_secret', i.clientSecret.trim());
  const r = await verifyStore(tx, brandId, st!.id);
  if (!r.ok) throw new Error(`Shopify refused the connection: ${r.message}`);
  // Parcels InstaWorld reported before these orders existed here are looked up again.
  await tx`update track.courier_connections set config = config - 'synced_until' where brand_id = ${brandId} and provider_code = 'instaworld'`;
  await queueImports(tx, brandId);
  return r.message;
}

export async function connectInsta(tx: Tx, brandId: string, apiKey: string): Promise<string> {
  const key = apiKey.trim();
  if (!key.startsWith('iw_')) throw new Error('An InstaWorld API key starts with iw_. The location key used by the Shopify app does not work here.');
  const r = await instaworldAdapter.verifyConnection!({ brandId, connectionId: '', config: {}, secret: async () => key });
  if (!r.ok) throw new Error(r.message);
  let [c] = await tx`select id from track.courier_connections where brand_id = ${brandId} and provider_code = 'instaworld' order by created_at limit 1`;
  if (!c) [c] = await tx`insert into track.courier_connections (brand_id, provider_code, label, shopify_company_names) values (${brandId}, 'instaworld', 'InstaWorld', ${INSTA_COMPANY_NAMES}) returning id`;
  await saveSecret(tx, brandId, 'connection', c!.id, 'api_key', key);
  await tx`update track.courier_connections set status = 'verified', verified_at = now(), last_checked_at = now(), last_error = null, config = (config - 'synced_until') || ${tx.json({ account: r.message.replace(/^Connected to /, '') })} where id = ${c!.id}`;
  await audit(tx, { brandId, action: 'courier_connection.verified', entityType: 'courier_connection', entityId: c!.id, details: { provider: 'instaworld' } });
  await queueImports(tx, brandId);
  return r.message;
}

export interface KlaviyoAccount { organization: string; currency: string | null; timezone: string | null; flows: { name: string; status: string }[] | null }

/**
 * Klaviyo API (official reference, revision header required): GET /api/accounts (accounts:read) proves the key works;
 * GET /api/flows (flows:read) lists the email flows and whether each is live. Read-only, never changes a flow.
 */
export async function readKlaviyo(key: string): Promise<KlaviyoAccount> {
  const base = process.env.KLAVIYO_API_BASE ?? 'https://a.klaviyo.com';
  const get = (path: string) => fetch(`${base}${path}`, { headers: { Authorization: `Klaviyo-API-Key ${key}`, accept: 'application/vnd.api+json', revision: KLAVIYO_REVISION }, signal: AbortSignal.timeout(10_000) });
  const res = await get('/api/accounts');
  if (!res.ok) throw new Error(`Klaviyo ${res.status}: ${res.status === 401 ? 'the API key was refused' : res.status === 403 ? 'the key cannot read the account (accounts:read)' : 'request failed'}`);
  const a = (await res.json())?.data?.[0]?.attributes;
  const organization = a?.contact_information?.organization_name;
  if (!organization) throw new Error('Klaviyo did not return an account for this key');
  const f = await get('/api/flows?fields[flow]=name,status,archived');
  const flows = f.ok ? ((await f.json())?.data ?? []) as { attributes: { name: string | null; status: string | null; archived: boolean | null } }[] : null;
  return { organization, currency: a.preferred_currency ?? null, timezone: a.timezone ?? null,
    flows: flows?.filter((x) => !x.attributes.archived).map((x) => ({ name: x.attributes.name ?? 'Unnamed flow', status: x.attributes.status ?? 'unknown' })) ?? null };
}

export async function connectKlaviyo(tx: Tx, brandId: string, apiKey: string): Promise<string> {
  const key = apiKey.trim();
  if (!key.startsWith('pk_')) throw new Error('A Klaviyo private key starts with pk_. The 6-character public key does not work here.');
  const acc = await readKlaviyo(key);
  let [c] = await tx`select id from core.integration_connections where brand_id = ${brandId} and provider = 'klaviyo'`;
  if (!c) [c] = await tx`insert into core.integration_connections (brand_id, kind, provider, label) values (${brandId}, 'email', 'klaviyo', 'Klaviyo') returning id`;
  await saveSecret(tx, brandId, 'connection', c!.id, 'api_key', key);
  await tx`update core.integration_connections set status = 'verified', verified_at = now(), last_checked_at = now(), last_error = null, config = ${tx.json(acc as never)} where id = ${c!.id}`;
  await audit(tx, { brandId, action: 'integration.verified', entityType: 'integration', entityId: c!.id, details: { provider: 'klaviyo' } });
  return `Connected to ${acc.organization}`;
}

/** Re-reads the account and flow statuses with the saved key. A refused key turns the connection red; a hiccup is only noted. */
export async function syncKlaviyo(tx: Tx, brandId: string, connectionId: string): Promise<string> {
  const [c] = await tx`select s.ciphertext from core.integration_connections c
    join core.integration_secrets s on s.owner_kind = 'connection' and s.owner_id = c.id and s.name = 'api_key'
    where c.id = ${connectionId} and c.brand_id = ${brandId} and c.provider = 'klaviyo' and c.status = 'verified'`;
  if (!c) return 'skipped: not connected';
  try {
    const acc = await readKlaviyo(decrypt(c.ciphertext));
    await tx`update core.integration_connections set last_checked_at = now(), last_error = null, config = ${tx.json(acc as never)} where id = ${connectionId}`;
    return 'updated';
  } catch (e) {
    const msg = (e as Error).message;
    const refused = /^Klaviyo 40[13]/.test(msg);
    await tx`update core.integration_connections set last_checked_at = now(), last_error = ${msg}, status = ${refused ? 'error' : 'verified'} where id = ${connectionId}`;
    return `failed: ${msg}`;
  }
}

export type Service = 'shopify' | 'instaworld' | 'klaviyo';
/** Forgets the saved keys. Imported orders and history stay. */
export async function disconnect(tx: Tx, brandId: string, service: Service) {
  if (service === 'shopify') {
    for (const s of await tx`update core.stores set status = 'pending', verified_at = null where brand_id = ${brandId} returning id`) await dropSecrets(tx, brandId, 'store', s.id);
  } else if (service === 'instaworld') {
    for (const c of await tx`update track.courier_connections set status = 'awaiting_credentials', verified_at = null where brand_id = ${brandId} and provider_code = 'instaworld' returning id`) await dropSecrets(tx, brandId, 'connection', c.id);
  } else {
    for (const c of await tx`update core.integration_connections set status = 'awaiting_credentials', verified_at = null where brand_id = ${brandId} and provider = 'klaviyo' returning id`) await dropSecrets(tx, brandId, 'connection', c.id);
  }
  await audit(tx, { brandId, action: 'integration.disconnected', details: { service } });
}

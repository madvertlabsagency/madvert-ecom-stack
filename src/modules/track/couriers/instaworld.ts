import type { Tx } from '@/core/db';
import { decrypt } from '@/core/crypto';
import { enqueue } from '@/core/jobs';
import { INSTA_MAP } from '../lean/insta';
import type { AdapterContext, CourierAdapter, CourierEvent } from './types';

/**
 * InstaWorld Merchant API v2, read-only, built from InstaWorld's official OpenAPI spec
 * (docs/couriers/instaworld/openapi.yaml):
 *   GET /me                                    brand and credential of the key (connection test)
 *   GET /shipments?updated_since=…&cursor=…    compact rows in ascending updated_at (incremental sync)
 *   GET /shipments/{tracking_number}/events    tracking history
 * Auth: `Authorization: Bearer iw_…`. The status map is shared with the lean tracking service.
 */
type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const base = () => process.env.INSTA_API_BASE ?? 'https://one-be.instaworld.pk/merchant-api/v2';

export class InstaError extends Error { constructor(message: string, public readonly status: number) { super(message); } }

async function get(key: string, path: string): Promise<J | null> {
  const res = await fetch(`${base()}${path}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return null;
  if (!res.ok) {
    const why = res.status === 401 ? 'the API key was refused' : res.status === 403 ? 'the API key is not allowed to read this' : res.status === 429 ? 'too many requests, try again shortly' : 'request failed';
    throw new InstaError(`InstaWorld ${res.status}: ${why}`, res.status);
  }
  return (await res.json()) as J;
}

/** Claims are internal to the merchant and UNKNOWN carries no information, so neither becomes a tracking event. */
const hidden = (code: string) => code === 'UNKNOWN' || code.startsWith('CLAIM_');

export function instaEvents(rows: J[]): CourierEvent[] {
  return rows.flatMap((e) => {
    const code = String(e.status ?? ''), when = e.occurred_at ?? e.recorded_at;
    if (!code || !when || hidden(code)) return [];
    return [{ providerStatus: code, canonicalStatus: INSTA_MAP[code] ?? null, description: e.status_label ? String(e.status_label) : null, occurredAt: new Date(when) }];
  });
}

const keyOf = async (ctx: AdapterContext) => {
  const key = await ctx.secret('api_key');
  if (!key) throw new Error('No InstaWorld API key is saved');
  return key;
};

export const instaworldAdapter: CourierAdapter = {
  code: 'instaworld', name: 'Insta World', integrationStatus: 'available',
  capabilities: ['verify_connection', 'fetch_tracking', 'event_history', 'status_mapping', 'polling'],
  async verifyConnection(ctx) {
    try {
      const me = await get(await keyOf(ctx), '/me');
      const name = me?.data?.brand?.name;
      if (!name) return { ok: false, message: 'InstaWorld did not return an account for this key' };
      const scopes = me!.data.credential?.scopes;
      if (Array.isArray(scopes) && !scopes.includes('shipments:read')) return { ok: false, message: 'This key cannot read shipments. Create a key with the shipments:read permission.' };
      return { ok: true, message: `Connected to ${name}` };
    } catch (e) { return { ok: false, message: (e as Error).message }; }
  },
  async fetchTracking(ctx, trackingNumbers) {
    const key = await keyOf(ctx);
    const out = [];
    for (const tn of trackingNumbers) {
      const body = await get(key, `/shipments/${encodeURIComponent(tn)}/events`);
      if (body) out.push({ trackingNumber: tn, events: instaEvents(Array.isArray(body.data) ? body.data : []) });
    }
    return out;
  },
};

const MAX_PAGES = 10;

/**
 * Incremental sync: asks InstaWorld which shipments changed since the last run and links them to our shipments, first by
 * tracking number, then by order number (an order that is still waiting for its tracking number). History is then read
 * by the normal `tracking.refresh` job. Rows that match no order here are counted, never invented.
 */
export async function syncInsta(tx: Tx, brandId: string, connectionId: string, now = new Date()) {
  const [cc] = await tx`select c.config, c.status, s.ciphertext from track.courier_connections c
                          left join core.integration_secrets s on s.owner_kind = 'connection' and s.owner_id = c.id and s.name = 'api_key'
                         where c.id = ${connectionId} and c.brand_id = ${brandId} and c.provider_code = 'instaworld' for update of c`;
  if (!cc?.ciphertext || cc.status !== 'verified') return { skipped: 'InstaWorld is not connected' };
  const key = decrypt(cc.ciphertext);
  const since = (cc.config?.synced_until as string | undefined) ?? new Date(now.getTime() - 60 * 86400_000).toISOString();
  const rows: J[] = [];
  let cursor: string | null = null;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = new URLSearchParams({ updated_since: since, limit: '100' });
      if (cursor) q.set('cursor', cursor);
      const body: J | null = await get(key, `/shipments?${q}`);
      rows.push(...(Array.isArray(body?.data) ? body!.data : []));
      cursor = body?.meta?.next_cursor ?? null;
      if (!cursor) break;
    }
  } catch (e) {
    const err = e as InstaError;
    if (err.status !== 401 && err.status !== 403) throw e; // temporary: the job retries
    await tx`update track.courier_connections set status = 'error', last_error = ${err.message}, last_checked_at = now() where id = ${connectionId}`;
    return { error: err.message };
  }

  let linked = 0, unmatched = 0;
  for (const r of rows) {
    if (!r.tracking_number) continue;
    const tn = String(r.tracking_number).trim(), ref = String(r.ref_no ?? '').trim().replace(/^#/, '');
    let [s] = await tx`select id from track.shipments where brand_id = ${brandId} and tracking_number_normalized = upper(regexp_replace(${tn}, '\\s', '', 'g'))`;
    if (!s && ref) {
      [s] = await tx`select s.id from track.shipments s join track.orders o on o.id = s.order_id
                      where s.brand_id = ${brandId} and ltrim(o.order_number, '#') = ${ref} and coalesce(s.tracking_number, '') = '' and s.current_status <> 'cancelled' and not s.is_demo
                      order by s.created_at limit 1`;
      if (s) await tx`update track.shipments set tracking_number = ${tn} where id = ${s.id}`;
    }
    if (!s) { unmatched++; continue; }
    linked++;
    await tx`update track.shipments set courier_connection_id = coalesce(courier_connection_id, ${connectionId}), courier_name = coalesce(${r.courier?.name ?? null}, courier_name),
               provider_code = case when provider_code in ('manual', 'shopify') then 'instaworld' else provider_code end where id = ${s.id}`;
    await enqueue(tx, 'tracking.refresh', { shipmentId: s.id }, { brandId, idempotencyKey: `insta:${s.id}:${r.updated_at ?? r.status_changed_at ?? now.toISOString()}`, maxAttempts: 3 });
  }
  // Stopped early on a very long list: continue from the last row. Otherwise overlap an hour so nothing slips through.
  const last = rows.at(-1)?.updated_at as string | undefined;
  const until = cursor && last ? new Date(last).toISOString() : new Date(now.getTime() - 3600_000).toISOString();
  await tx`update track.courier_connections set config = config || ${tx.json({ synced_until: until, last_unmatched: unmatched } as never)}, last_checked_at = now(), last_error = null where id = ${connectionId}`;
  return { scanned: rows.length, linked, unmatched };
}

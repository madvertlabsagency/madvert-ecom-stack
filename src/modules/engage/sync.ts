/**
 * Customer synchronisation from Madvert Track's Shopify orders (no extra Shopify scope needed: Track already imports
 * orders with the customer id, first name, contact email/phone and Shopify's email-marketing state).
 *
 * Identity rules (docs/engage/CUSTOMER_DATA_OWNERSHIP.md):
 *  1. An order is matched by Shopify customer id, then email hash, then phone hash. Names are never used.
 *  2. A key already owned by a DIFFERENT customer is not moved: the pair becomes a merge candidate for a person.
 *  3. No match: a new customer is created. Each order is linked once (engage.order_links); re-running is idempotent.
 */
import type { Tx } from '@/core/db';
import { emailHash, maskEmail, phoneHash, phoneLast4 } from '@/core/crypto';
import { refreshStats } from './stats';

type Kind = 'shopify_customer_id' | 'email_hash' | 'phone_hash';
export interface Keys { shopify_customer_id?: string | null; email_hash?: string | null; phone_hash?: string | null }
const ORDER: Kind[] = ['shopify_customer_id', 'email_hash', 'phone_hash'];
const LABEL: Record<Kind, string> = { shopify_customer_id: 'Shopify customer id', email_hash: 'email address', phone_hash: 'phone number' };

/**
 * Pure: which customer an order belongs to, given which customer owns each of its keys and which keys each candidate
 * already holds. A match on a weaker key is refused when the order carries a stronger key of a kind the candidate
 * already has with a DIFFERENT value (another Shopify account, another email): in Pakistan families often share one
 * phone, so a shared phone alone must not join two people. Refused matches become merge candidates.
 */
export function resolve(keys: Keys, owners: Partial<Record<Kind, string>>, held: (customerId: string) => Partial<Record<Kind, string[]>> = () => ({})):
  { customerId: string | null; matchedBy: Kind | null; conflicts: { kind: Kind; owner: string }[] } {
  let customerId: string | null = null, matchedBy: Kind | null = null;
  for (let i = 0; i < ORDER.length; i++) {
    const k = ORDER[i]!;
    if (!keys[k] || !owners[k]) continue;
    const has = held(owners[k]!);
    const contradicted = ORDER.slice(0, i).some((s) => keys[s] && (has[s] ?? []).length > 0 && !(has[s] ?? []).includes(keys[s]!));
    if (contradicted) continue;
    customerId = owners[k]!; matchedBy = k; break;
  }
  const conflicts = ORDER.filter((k) => keys[k] && owners[k] && owners[k] !== customerId).map((k) => ({ kind: k, owner: owners[k]! }));
  return { customerId, matchedBy, conflicts };
}

export async function nextCustomerCode(tx: Tx, brandId: string) {
  const [c] = await tx`select engage.next_code(${brandId}, 'customer', 'CU', 5) as code`;
  return c!.code as string;
}

export async function addCandidate(tx: Tx, brandId: string, a: string, b: string, reason: string) {
  const [x, y] = a < b ? [a, b] : [b, a];
  await tx`insert into engage.merge_candidates (brand_id, a_id, b_id, reason) values (${brandId}, ${x}, ${y}, ${reason}) on conflict (brand_id, a_id, b_id) do nothing`;
}

/** Attach identity keys to a customer; keys owned by someone else become merge candidates. Returns conflicts found. */
export async function attachKeys(tx: Tx, brandId: string, customerId: string, keys: Keys, source: string, context: string): Promise<number> {
  let conflicts = 0;
  for (const k of ORDER) {
    const v = keys[k];
    if (!v) continue;
    const [own] = await tx`select customer_id from engage.identities where brand_id = ${brandId} and kind = ${k} and value = ${v}`;
    if (!own) await tx`insert into engage.identities (brand_id, customer_id, kind, value, source) values (${brandId}, ${customerId}, ${k}, ${v}, ${source}) on conflict do nothing`;
    else if (own.customer_id !== customerId) { conflicts++; await addCandidate(tx, brandId, customerId, own.customer_id, `Same ${LABEL[k]} (${context})`); }
  }
  return conflicts;
}

export interface SyncResult { scanned: number; linked: number; created: number; conflicts: number; consentChanges: number }

/** Links every not-yet-linked Track order (and refreshes contact/consent from orders changed since the last sync). */
export async function syncFromTrack(tx: Tx, brandId: string, today: string, opts: { full?: boolean } = {}): Promise<SyncResult> {
  const [st] = await tx`select last_sync_at, is_demo from engage.settings where brand_id = ${brandId}`;
  if (!st) throw new Error('Madvert Engage is not set up for this brand');
  const [b] = await tx`select is_demo from core.brands where id = ${brandId}`;
  if (b?.is_demo || st.is_demo) throw new Error('Demo workspaces are never synchronised with Shopify or Track');
  const [run] = await tx`insert into engage.sync_runs (brand_id, kind, status) values (${brandId}, 'track_orders', 'running') returning id`;
  const since = opts.full ? null : (st.last_sync_at as Date | null);
  const orders = await tx`
    select o.id, o.order_number, o.shopify_customer_id, o.customer_first_name, o.email_hash, o.phone_hash, o.phone_last4, o.contact_email, o.contact_phone, o.marketing_consent,
           o.ship_city, o.ship_province, upper(left(o.ship_country, 2)) as country, coalesce(o.shopify_updated_at, o.placed_at) as seen_at, l.customer_id as linked
      from track.orders o left join engage.order_links l on l.order_id = o.id
     where o.brand_id = ${brandId} and not o.is_demo and (l.order_id is null or ${since}::timestamptz is null or o.updated_at > ${since}::timestamptz)
     order by o.placed_at, o.id`;
  const res: SyncResult = { scanned: orders.length, linked: 0, created: 0, conflicts: 0, consentChanges: 0 };
  for (const o of orders) {
    const keys: Keys = { shopify_customer_id: o.shopify_customer_id, email_hash: o.email_hash, phone_hash: o.phone_hash };
    let customerId = o.linked as string | null;
    let matchedBy: string = 'manual';
    if (!customerId) {
      const owners: Partial<Record<Kind, string>> = {};
      const idRows = await tx`select kind, customer_id from engage.identities i join engage.customers c on c.id = i.customer_id
                               where i.brand_id = ${brandId} and c.status = 'active' and ((kind = 'shopify_customer_id' and value = ${o.shopify_customer_id ?? ''})
                                  or (kind = 'email_hash' and value = ${o.email_hash ?? ''}) or (kind = 'phone_hash' and value = ${o.phone_hash ?? ''}))`;
      for (const r of idRows) owners[r.kind as Kind] = r.customer_id;
      const heldBy = new Map<string, Partial<Record<Kind, string[]>>>();
      for (const cid of new Set(Object.values(owners))) {
        const h: Partial<Record<Kind, string[]>> = {};
        for (const r of await tx`select kind, value from engage.identities where customer_id = ${cid}`) (h[r.kind as Kind] ??= []).push(r.value as string);
        heldBy.set(cid, h);
      }
      const m = resolve(keys, owners, (cid) => heldBy.get(cid) ?? {});
      customerId = m.customerId; matchedBy = m.matchedBy ?? 'new_customer';
      if (!customerId) {
        const code = await nextCustomerCode(tx, brandId);
        const [c] = await tx`insert into engage.customers (brand_id, code, display_name, first_name, acquisition_source, city, province, country, email_masked, phone_last4)
          values (${brandId}, ${code}, ${o.customer_first_name || code}, ${o.customer_first_name}, 'shopify', ${o.ship_city}, ${o.ship_province}, ${o.country}, ${maskEmail(o.contact_email)}, ${o.phone_last4})
          returning id`;
        customerId = c!.id as string; res.created++;
      }
      await tx`insert into engage.order_links (order_id, brand_id, customer_id, matched_by) values (${o.id}, ${brandId}, ${customerId}, ${matchedBy}) on conflict (order_id) do nothing`;
      res.linked++;
    }
    res.conflicts += await attachKeys(tx, brandId, customerId!, keys, 'shopify', `order ${o.order_number}`);
    await tx`update engage.customers set first_name = coalesce(first_name, ${o.customer_first_name}),
               display_name = case when display_name = code and ${o.customer_first_name}::text is not null then ${o.customer_first_name} else display_name end,
               city = coalesce(${o.ship_city}, city), province = coalesce(${o.ship_province}, province), country = coalesce(${o.country}, country),
               email_masked = coalesce(${maskEmail(o.contact_email)}, email_masked), phone_last4 = coalesce(${o.phone_last4}, phone_last4)
             where id = ${customerId} and status = 'active'`;
    if (o.contact_email || o.contact_phone) {
      await tx`insert into engage.customer_contacts (customer_id, brand_id, email, phone) values (${customerId}, ${brandId}, ${o.contact_email}, ${o.contact_phone})
               on conflict (customer_id) do update set email = coalesce(excluded.email, engage.customer_contacts.email), phone = coalesce(excluded.phone, engage.customer_contacts.phone), updated_at = now()`;
    }
    // Shopify's email-marketing state on the order, time-ordered: an older order never overrides a newer record.
    if (o.marketing_consent !== null && o.marketing_consent !== undefined) {
      const status = o.marketing_consent ? 'granted' : 'denied';
      const [cur] = await tx`select status, recorded_at from engage.consent_current where customer_id = ${customerId} and channel = 'email'`;
      if (!cur || (cur.status !== status && new Date(cur.recorded_at) < new Date(o.seen_at))) {
        await tx`insert into engage.consent_events (brand_id, customer_id, channel, status, source, evidence, recorded_at)
                 values (${brandId}, ${customerId}, 'email', ${status}, 'shopify', ${`Shopify order ${o.order_number}`}, ${o.seen_at})`;
        res.consentChanges++;
      }
    }
  }
  await refreshStats(tx, brandId, today);
  await tx`update engage.settings set last_sync_at = now() where brand_id = ${brandId}`;
  await tx`update engage.sync_runs set status = 'succeeded', finished_at = now(), stats = ${tx.json(res as never)} where id = ${run!.id}`;
  return res;
}

/** Hashes for a typed email/phone, using the same normalisation as Track. */
export const keysFor = (email: string | null, phone: string | null): Keys => ({ email_hash: email ? emailHash(email) : null, phone_hash: phone ? phoneHash(phone) : null });
export const maskedFor = (email: string | null, phone: string | null) => ({ email_masked: maskEmail(email), phone_last4: phone ? phoneLast4(phone) : null });

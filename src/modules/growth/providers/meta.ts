/**
 * Meta Marketing API adapter (read-only). Built from Meta's official Insights API documentation:
 *   GET https://graph.facebook.com/{version}/act_{AD_ACCOUNT_ID}/insights
 *   params: level (campaign | ad), time_range {"since","until"}, time_increment=1, fields, limit; paging via paging.cursors.after
 *   fields used: account_currency, campaign_id, campaign_name, adset_id, adset_name, ad_id, ad_name, spend, impressions, reach,
 *                clicks, inline_link_clicks, actions, action_values, video_play_actions, video_p25_watched_actions,
 *                video_p50/p75/p100_watched_actions, video_thruplay_watched_actions, date_start, date_stop (3-second views: action type video_view)
 *   account check: GET /{version}/act_{id}?fields=name,currency,timezone_name,account_status
 *   rate limiting: error code 613 / 17 / 80004 => back off and retry later (never hammer).
 * Docs: https://developers.facebook.com/docs/marketing-api/insights and
 *       https://developers.facebook.com/docs/marketing-api/reference/ad-account/insights
 *
 * Nothing here writes to Meta. Tokens are read from core.integration_secrets on the server only.
 * An account is "connected" only after verifyAccount() succeeds with a real authenticated request.
 */
import type { Tx } from '@/core/db';
import { decrypt, encrypt } from '@/core/crypto';
import { audit } from '@/core/audit';
import { parseMoney } from '@/modules/profit/money';
import { addDaysIso } from '../metrics';

export interface MetaDeps { fetch: typeof fetch; base: string; version: string; sleep?: (ms: number) => Promise<void> }
export function metaDepsFromEnv(): MetaDeps {
  return { fetch, base: process.env.META_GRAPH_API_BASE || 'https://graph.facebook.com', version: process.env.META_API_VERSION || 'v27.0' };
}

export class MetaError extends Error {
  constructor(message: string, public code: number | null, public status: number, public rateLimited: boolean) { super(message); }
}
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80000, 80003, 80004, 80014]);

/** Account IDs are digits, optionally prefixed act_. */
export function normalizeActId(v: string) {
  const d = v.trim().replace(/^act_/i, '');
  if (!/^\d{5,25}$/.test(d)) throw new Error('A Meta ad account ID is a number like act_1234567890.');
  return `act_${d}`;
}

export async function call(d: MetaDeps, token: string, path: string, params: Record<string, string>) {
  const url = new URL(`${d.base}/${d.version}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  // The token travels in the Authorization header, so it never appears in a URL that could be logged.
  const res = await d.fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const e = body.error ?? {};
    const code = typeof e.code === 'number' ? e.code : null;
    throw new MetaError(`Meta API ${res.status}${code ? ` (code ${code})` : ''}: ${String(e.message ?? 'request failed').slice(0, 200)}`, code, res.status, code !== null && RATE_LIMIT_CODES.has(code));
  }
  return body;
}

/** Real authenticated request. Returns the account's own name, currency and timezone. */
export async function verifyAccount(d: MetaDeps, token: string, actId: string) {
  const b = await call(d, token, normalizeActId(actId), { fields: 'name,currency,timezone_name,account_status' });
  return { name: String(b.name ?? actId), currency: String(b.currency ?? ''), timezone: (b.timezone_name as string) ?? null, accountStatus: Number(b.account_status ?? 0) };
}

export interface MetaInsightRow {
  account_currency?: string; campaign_id?: string; campaign_name?: string; adset_id?: string; adset_name?: string; ad_id?: string; ad_name?: string;
  spend?: string; impressions?: string; reach?: string; clicks?: string; inline_link_clicks?: string; date_start: string; date_stop?: string;
  actions?: { action_type: string; value: string }[]; action_values?: { action_type: string; value: string }[];
  video_play_actions?: { action_type: string; value: string }[]; video_p25_watched_actions?: { action_type: string; value: string }[]; video_p100_watched_actions?: { action_type: string; value: string }[];
  video_p50_watched_actions?: { action_type: string; value: string }[]; video_p75_watched_actions?: { action_type: string; value: string }[]; video_thruplay_watched_actions?: { action_type: string; value: string }[];
}
const FIELDS = 'account_currency,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,video_play_actions,video_thruplay_watched_actions,video_p25_watched_actions,video_p50_watched_actions,video_p75_watched_actions,video_p100_watched_actions,date_start,date_stop';

/**
 * Meta reports the same purchase under several action types (omni_purchase includes website + app + offline; purchase and
 * offsite_conversion.fb_pixel_purchase overlap). Take exactly one, in this order, so purchases are never double counted.
 */
export const PURCHASE_TYPES = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'];
const pick = (list: { action_type: string; value: string }[] | undefined, types: string[]) => {
  for (const t of types) { const a = list?.find((x) => x.action_type === t); if (a) return a.value; }
  return null;
};
const int = (v: string | undefined | null) => (v === undefined || v === null || v === '' ? 0 : Math.round(Number(v)));

const optInt = (v: string | null) => (v === null ? null : int(v));

/** Converts one Insights row into our normalized shape. Money is parsed from the decimal string, never via float. */
export function normalizeInsight(r: MetaInsightRow, currency: string) {
  const cur = r.account_currency || currency;
  const p = pick(r.actions, PURCHASE_TYPES);
  const pv = pick(r.action_values, PURCHASE_TYPES);
  return {
    day: r.date_start, campaignExternalId: r.campaign_id ?? null, campaignName: r.campaign_name ?? null, adSetExternalId: r.adset_id ?? null, adSetName: r.adset_name ?? null,
    adExternalId: r.ad_id ?? null, adName: r.ad_name ?? null, currency: cur,
    spendMinor: r.spend ? parseMoney(roundDecimal(r.spend, cur), cur) : 0, impressions: int(r.impressions), reach: r.reach === undefined ? null : int(r.reach), clicks: int(r.clicks),
    linkClicks: int(r.inline_link_clicks), landingPageViews: pick(r.actions, ['landing_page_view']) === null ? null : int(pick(r.actions, ['landing_page_view'])),
    addToCart: pick(r.actions, ['omni_add_to_cart', 'add_to_cart', 'offsite_conversion.fb_pixel_add_to_cart']) === null ? null : int(pick(r.actions, ['omni_add_to_cart', 'add_to_cart', 'offsite_conversion.fb_pixel_add_to_cart'])),
    initiateCheckout: pick(r.actions, ['omni_initiated_checkout', 'initiate_checkout', 'offsite_conversion.fb_pixel_initiate_checkout']) === null ? null : int(pick(r.actions, ['omni_initiated_checkout', 'initiate_checkout', 'offsite_conversion.fb_pixel_initiate_checkout'])),
    purchases: p === null ? 0 : Number(p), purchaseValueMinor: pv ? parseMoney(roundDecimal(pv, cur), cur) : 0,
    videoPlays: pick(r.video_play_actions, ['video_view']) === null ? null : int(pick(r.video_play_actions, ['video_view'])),
    videoP25: pick(r.video_p25_watched_actions, ['video_view']) === null ? null : int(pick(r.video_p25_watched_actions, ['video_view'])),
    video3s: optInt(pick(r.actions, ['video_view'])), thruplays: optInt(pick(r.video_thruplay_watched_actions, ['video_view'])),
    videoP50: optInt(pick(r.video_p50_watched_actions, ['video_view'])), videoP75: optInt(pick(r.video_p75_watched_actions, ['video_view'])),
    videoP100: pick(r.video_p100_watched_actions, ['video_view']) === null ? null : int(pick(r.video_p100_watched_actions, ['video_view'])),
  };
}
/** Meta may send more decimals than the currency has (e.g. "1234.567"): round half-up on the string. */
export function roundDecimal(v: string, currency: string) {
  const exp = ['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'HUF', 'TWD'].includes(currency.toUpperCase()) ? 0 : 2;
  const m = /^(\d+)(?:\.(\d+))?$/.exec(v.trim());
  if (!m) throw new Error(`Unexpected amount from Meta: ${v.slice(0, 20)}`);
  const frac = m[2] ?? '';
  if (frac.length <= exp) return v.trim();
  let n = BigInt(m[1]! + frac.slice(0, exp));
  if (Number(frac[exp]) >= 5) n += 1n;
  const s = n.toString().padStart(exp + 1, '0');
  return exp ? `${s.slice(0, -exp)}.${s.slice(-exp)}` : s;
}

/** Fetches every page of daily insights for a level and range, with bounded retries on rate limits. */
export async function fetchInsights(d: MetaDeps, token: string, actId: string, level: 'campaign' | 'ad', since: string, until: string) {
  const out: MetaInsightRow[] = [];
  let after: string | null = null, requests = 0;
  for (let page = 0; page < 200; page++) {
    const params: Record<string, string> = { level, fields: FIELDS, time_range: JSON.stringify({ since, until }), time_increment: '1', limit: '500' };
    if (after) params.after = after;
    let body: { data?: MetaInsightRow[]; paging?: { cursors?: { after?: string }; next?: string } } | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { body = await call(d, token, `${normalizeActId(actId)}/insights`, params); requests++; break; }
      catch (e) {
        if (!(e instanceof MetaError) || !e.rateLimited || attempt === 2) throw e;
        await (d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(2000 * 2 ** attempt);
      }
    }
    out.push(...(body?.data ?? []));
    after = body?.paging?.next ? body?.paging?.cursors?.after ?? null : null;
    if (!after) break;
  }
  return { rows: out, requests };
}

// ---------------------------------------------------------------------------
// Connection management (server only)
// ---------------------------------------------------------------------------
/** Stores the token encrypted and creates the account as pending_verification. It is not "connected" yet. */
export async function saveMetaAccount(tx: Tx, ctx: { brandId: string; userId: string | null }, input: { actId: string; token: string; maxDailyBudgetMinor?: number | null; fxToBrand?: string | null; market?: string | null }) {
  const act = normalizeActId(input.actId);
  if (input.token.trim().length < 20) throw new Error('Paste the full access token of a Meta system user with ads_read permission.');
  const [conn] = await tx`insert into core.integration_connections (brand_id, kind, provider, label, status, config) values (${ctx.brandId}, 'advertising', 'meta', ${`Meta ${act}`}, 'pending_verification', ${tx.json({ ad_account: act } as never)}) returning id`;
  await tx`insert into core.integration_secrets (brand_id, owner_kind, owner_id, name, ciphertext) values (${ctx.brandId}, 'connection', ${conn!.id}, 'access_token', ${encrypt(input.token.trim())})
    on conflict (owner_kind, owner_id, name) do update set ciphertext = excluded.ciphertext, rotated_at = now()`;
  const [a] = await tx`insert into growth.ad_accounts (brand_id, provider, external_id, name, currency, market, connection_id, status, fx_to_brand, max_daily_budget_minor)
    values (${ctx.brandId}, 'meta', ${act}, ${act}, 'USD', ${input.market ?? null}, ${conn!.id}, 'pending_verification', ${input.fxToBrand ?? null}, ${input.maxDailyBudgetMinor ?? null})
    on conflict (brand_id, provider, external_id) do update set connection_id = excluded.connection_id, status = 'pending_verification', last_error = null returning id`;
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'growth.meta.saved', entityType: 'ad_account', entityId: a!.id, details: { act } });
  return a!.id as string;
}

export async function tokenFor(tx: Tx, accountId: string) {
  const [x] = await tx`select s.ciphertext from growth.ad_accounts a join core.integration_secrets s on s.owner_kind = 'connection' and s.owner_id = a.connection_id and s.name = 'access_token' where a.id = ${accountId}`;
  if (!x) throw new Error('No access token stored for this account.');
  return decrypt(x.ciphertext as string);
}

/** Verifies with a real API call. Only success sets status = connected (and records the account's real currency). */
export async function verifyMetaAccount(tx: Tx, accountId: string, d: MetaDeps) {
  const [a] = await tx`select id, brand_id, external_id, connection_id from growth.ad_accounts where id = ${accountId} and provider = 'meta'`;
  if (!a) throw new Error('Account not found');
  try {
    const v = await verifyAccount(d, await tokenFor(tx, accountId), a.external_id as string);
    await tx`update growth.ad_accounts set status = 'connected', name = ${v.name}, currency = ${v.currency || 'USD'}, timezone = ${v.timezone}, verified_at = now(), last_error = null where id = ${accountId}`;
    await tx`update core.integration_connections set status = 'verified', verified_at = now(), last_checked_at = now(), last_error = null where id = ${a.connection_id}`;
    await tx`insert into growth.sync_runs (brand_id, ad_account_id, provider, kind, status, requests, message, finished_at) values (${a.brand_id}, ${accountId}, 'meta', 'verify', 'ok', 1, ${`Verified ${v.name} (${v.currency})`}, now())`;
    return { ok: true as const, ...v };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    await tx`update growth.ad_accounts set status = 'error', last_error = ${msg} where id = ${accountId}`;
    await tx`update core.integration_connections set status = 'error', last_checked_at = now(), last_error = ${msg} where id = ${a.connection_id}`;
    await tx`insert into growth.sync_runs (brand_id, ad_account_id, provider, kind, status, requests, message, finished_at) values (${a.brand_id}, ${accountId}, 'meta', 'verify', 'error', 1, ${msg}, now())`;
    return { ok: false as const, error: msg };
  }
}

/**
 * Pulls daily campaign- and ad-level insights for [today - days, today] and upserts them. Re-running is idempotent
 * (primary key level + entity + day), and recent days are refreshed every run because Meta restates them.
 */
export async function syncMetaAccount(tx: Tx, accountId: string, d: MetaDeps, o: { today: string; days?: number }) {
  const [a] = await tx`select a.*, s.currency as brand_currency from growth.ad_accounts a join growth.settings s on s.brand_id = a.brand_id where a.id = ${accountId} and a.provider = 'meta'`;
  if (!a) throw new Error('Account not found');
  if (a.status !== 'connected') return { skipped: `Account status is ${a.status}; verify it first.` };
  const since = addDaysIso(o.today, -(o.days ?? 3)), until = o.today;
  const brandCur = (a.brand_currency as string).trim(), accCur = (a.currency as string).trim();
  const fx = accCur === brandCur ? '1' : a.fx_to_brand ? String(a.fx_to_brand) : null;
  const [run] = await tx`insert into growth.sync_runs (brand_id, ad_account_id, provider, kind, range_from, range_to, status) values (${a.brand_id}, ${accountId}, 'meta', 'insights', ${since}, ${until}, 'running') returning id`;
  try {
    if (!fx) throw new Error(`Set the ${accCur} to ${brandCur} exchange rate for this account before syncing.`);
    const token = await tokenFor(tx, accountId);
    const camp = await fetchInsights(d, token, a.external_id, 'campaign', since, until);
    const ads = await fetchInsights(d, token, a.external_id, 'ad', since, until);
    let n = 0;
    const campIds = new Map<string, string>();
    const ensureCampaign = async (ext: string, name: string | null) => {
      if (campIds.has(ext)) return campIds.get(ext)!;
      const [c] = await tx`insert into growth.campaigns (brand_id, ad_account_id, external_id, name, channel) values (${a.brand_id}, ${accountId}, ${ext}, ${name ?? ext}, 'meta')
        on conflict (ad_account_id, external_id) do update set name = coalesce(${name}, growth.campaigns.name), updated_at = now() returning id`;
      campIds.set(ext, c!.id as string); return c!.id as string;
    };
    const upsert = async (level: 'campaign' | 'ad', entity: string, campaignId: string, x: ReturnType<typeof normalizeInsight>) => {
      const conv = (m: number) => Math.round(m * Number(fx));
      await tx`insert into growth.insights_daily (brand_id, level, entity_id, campaign_id, day, source, currency, spend_minor, fx_rate, spend_brand_minor, impressions, reach, clicks, link_clicks,
          landing_page_views, add_to_cart, initiate_checkout, purchases, purchase_value_minor, purchase_value_brand_minor, video_plays, video_3s, thruplays, video_p25, video_p50, video_p75, video_p100, synced_at)
        values (${a.brand_id}, ${level}, ${entity}, ${campaignId}, ${x.day}, 'api', ${x.currency}, ${x.spendMinor}, ${fx}, ${conv(x.spendMinor)}, ${x.impressions}, ${x.reach}, ${x.clicks}, ${x.linkClicks},
          ${x.landingPageViews}, ${x.addToCart}, ${x.initiateCheckout}, ${x.purchases}, ${x.purchaseValueMinor}, ${conv(x.purchaseValueMinor)}, ${x.videoPlays}, ${x.video3s}, ${x.thruplays}, ${x.videoP25}, ${x.videoP50}, ${x.videoP75}, ${x.videoP100}, now())
        on conflict (level, entity_id, day) do update set source = 'api', currency = excluded.currency, spend_minor = excluded.spend_minor, fx_rate = excluded.fx_rate, spend_brand_minor = excluded.spend_brand_minor, impressions = excluded.impressions,
          reach = excluded.reach, clicks = excluded.clicks, link_clicks = excluded.link_clicks, landing_page_views = excluded.landing_page_views, add_to_cart = excluded.add_to_cart,
          initiate_checkout = excluded.initiate_checkout, purchases = excluded.purchases, purchase_value_minor = excluded.purchase_value_minor, purchase_value_brand_minor = excluded.purchase_value_brand_minor,
          video_plays = excluded.video_plays, video_3s = excluded.video_3s, thruplays = excluded.thruplays, video_p25 = excluded.video_p25, video_p50 = excluded.video_p50, video_p75 = excluded.video_p75, video_p100 = excluded.video_p100, synced_at = now()`;
      n++;
    };
    for (const r of camp.rows) {
      const x = normalizeInsight(r, accCur);
      if (!x.campaignExternalId) continue;
      const cid = await ensureCampaign(x.campaignExternalId, x.campaignName);
      await upsert('campaign', cid, cid, x);
    }
    for (const r of ads.rows) {
      const x = normalizeInsight(r, accCur);
      if (!x.campaignExternalId || !x.adExternalId) continue;
      const cid = await ensureCampaign(x.campaignExternalId, x.campaignName);
      let adSet: string | null = null;
      if (x.adSetExternalId) {
        const [s] = await tx`insert into growth.ad_sets (brand_id, campaign_id, external_id, name) values (${a.brand_id}, ${cid}, ${x.adSetExternalId}, ${x.adSetName ?? x.adSetExternalId})
          on conflict (campaign_id, external_id) do update set name = excluded.name returning id`;
        adSet = s!.id as string;
      }
      const [ad] = await tx`insert into growth.ads (brand_id, campaign_id, ad_set_id, external_id, name) values (${a.brand_id}, ${cid}, ${adSet}, ${x.adExternalId}, ${x.adName ?? x.adExternalId})
        on conflict (campaign_id, external_id) do update set name = excluded.name, ad_set_id = coalesce(excluded.ad_set_id, growth.ads.ad_set_id) returning id`;
      await upsert('ad', ad!.id as string, cid, x);
    }
    await tx`update growth.sync_runs set status = 'ok', rows_upserted = ${n}, requests = ${camp.requests + ads.requests}, finished_at = now() where id = ${run!.id}`;
    await tx`update growth.ad_accounts set last_synced_at = now(), last_error = null where id = ${accountId}`;
    return { rows: n, requests: camp.requests + ads.requests };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    const rate = e instanceof MetaError && e.rateLimited;
    await tx`update growth.sync_runs set status = 'error', message = ${msg}, finished_at = now() where id = ${run!.id}`;
    // A rate limit is temporary: keep the account connected and retry on the next run. Auth errors flip it to error.
    await tx`update growth.ad_accounts set last_error = ${msg}, status = case when ${rate} then status else 'error' end where id = ${accountId}`;
    return { error: msg };
  }
}

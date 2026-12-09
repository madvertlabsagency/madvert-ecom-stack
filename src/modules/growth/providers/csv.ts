/**
 * CSV import for advertising data from any platform (Meta, Google Ads, TikTok exports or a manual sheet).
 * Columns (header names, case-insensitive): date, campaign_id, campaign_name, ad_id (optional), ad_name (optional),
 * spend, impressions, clicks, link_clicks, purchases, purchase_value, reach (optional).
 * Re-importing the same file is idempotent: rows upsert on (level, entity, day). Amounts are decimals in the
 * account currency and are parsed exactly (no floats).
 */
import Papa from 'papaparse';
import type { Tx } from '@/core/db';
import { parseMoney } from '@/modules/profit/money';
import { audit } from '@/core/audit';
import { containsPii } from '../metrics';

export interface CsvResult { rows: number; campaigns: number; ads: number; errors: { line: number; message: string }[] }
const REQUIRED = ['date', 'campaign_id', 'campaign_name', 'spend', 'impressions'];

export async function importAdCsv(tx: Tx, ctx: { brandId: string; userId: string | null }, accountId: string, text: string): Promise<CsvResult> {
  const [a] = await tx`select a.id, a.currency, a.fx_to_brand, s.currency as brand_currency, a.provider from growth.ad_accounts a join growth.settings s on s.brand_id = a.brand_id where a.id = ${accountId} and a.brand_id = ${ctx.brandId}`;
  if (!a) throw new Error('Account not found');
  const accCur = (a.currency as string).trim(), brandCur = (a.brand_currency as string).trim();
  const fx = accCur === brandCur ? '1' : a.fx_to_brand ? String(a.fx_to_brand) : null;
  if (!fx) throw new Error(`Set the ${accCur} to ${brandCur} exchange rate for this account first.`);
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') });
  const head = parsed.meta.fields ?? [];
  const miss = REQUIRED.filter((k) => !head.includes(k));
  if (miss.length) throw new Error(`Missing column(s): ${miss.join(', ')}`);
  if (parsed.data.length > 50_000) throw new Error('At most 50,000 rows per file.');
  const res: CsvResult = { rows: 0, campaigns: 0, ads: 0, errors: [] };
  const camps = new Map<string, string>(), adsSeen = new Map<string, string>();
  const channel = a.provider === 'google_ads' ? 'google_ads' : a.provider === 'tiktok' ? 'tiktok' : a.provider === 'meta' ? 'meta' : 'other';
  const num = (v: string | undefined) => { const s = (v ?? '').replace(/[,\s]/g, ''); if (s === '') return 0; if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`"${v}" is not a number`); return Number(s); };
  const money = (v: string | undefined) => { const s = (v ?? '').replace(/[,\s]/g, ''); return s === '' ? 0 : parseMoney(s, accCur); };
  for (const [i, r] of parsed.data.entries()) {
    const line = i + 2;
    try {
      const day = (r.date ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('date must be YYYY-MM-DD');
      if ([r.campaign_name, r.ad_name].some((v) => v && containsPii(v))) throw new Error('Remove personal data (emails/phones) from names');
      const ext = (r.campaign_id ?? '').trim();
      if (!ext) throw new Error('campaign_id is empty');
      let cid = camps.get(ext);
      if (!cid) {
        const [c] = await tx`insert into growth.campaigns (brand_id, ad_account_id, external_id, name, channel) values (${ctx.brandId}, ${accountId}, ${ext}, ${r.campaign_name!.trim()}, ${channel})
          on conflict (ad_account_id, external_id) do update set name = excluded.name, updated_at = now() returning id`;
        cid = c!.id as string; camps.set(ext, cid);
      }
      const spend = money(r.spend), value = money(r.purchase_value);
      const vals = { impressions: num(r.impressions), clicks: num(r.clicks), link: num(r.link_clicks || r.clicks), purchases: num(r.purchases), reach: r.reach ? num(r.reach) : null };
      if (vals.link > vals.impressions && vals.impressions > 0) throw new Error('link_clicks exceed impressions');
      let level: 'campaign' | 'ad' = 'campaign', entity = cid;
      const adExt = (r.ad_id ?? '').trim();
      if (adExt) {
        let aid = adsSeen.get(`${cid}:${adExt}`);
        if (!aid) {
          const [ad] = await tx`insert into growth.ads (brand_id, campaign_id, external_id, name) values (${ctx.brandId}, ${cid}, ${adExt}, ${(r.ad_name ?? adExt).trim()}) on conflict (campaign_id, external_id) do update set name = excluded.name returning id`;
          aid = ad!.id as string; adsSeen.set(`${cid}:${adExt}`, aid);
        }
        level = 'ad'; entity = aid;
      }
      await tx`insert into growth.insights_daily (brand_id, level, entity_id, campaign_id, day, source, currency, spend_minor, fx_rate, spend_brand_minor, impressions, reach, clicks, link_clicks, purchases, purchase_value_minor, purchase_value_brand_minor)
        values (${ctx.brandId}, ${level}, ${entity}, ${cid}, ${day}, 'csv', ${accCur}, ${spend}, ${fx}, ${Math.round(spend * Number(fx))}, ${vals.impressions}, ${vals.reach}, ${vals.clicks}, ${vals.link}, ${vals.purchases}, ${value}, ${Math.round(value * Number(fx))})
        on conflict (level, entity_id, day) do update set spend_minor = excluded.spend_minor, fx_rate = excluded.fx_rate, spend_brand_minor = excluded.spend_brand_minor, impressions = excluded.impressions, reach = excluded.reach,
          clicks = excluded.clicks, link_clicks = excluded.link_clicks, purchases = excluded.purchases, purchase_value_minor = excluded.purchase_value_minor, purchase_value_brand_minor = excluded.purchase_value_brand_minor, source = 'csv', synced_at = now()`;
      res.rows++;
    } catch (e) { if (res.errors.length < 50) res.errors.push({ line, message: (e as Error).message }); }
  }
  // Ad-only files: roll ad rows up to campaign level for days that have no campaign row from the file.
  if (adsSeen.size) {
    await tx`insert into growth.insights_daily (brand_id, level, entity_id, campaign_id, day, source, currency, spend_minor, fx_rate, spend_brand_minor, impressions, clicks, link_clicks, purchases, purchase_value_minor, purchase_value_brand_minor)
      select ${ctx.brandId}, 'campaign', i.campaign_id, i.campaign_id, i.day, 'csv', max(i.currency), sum(i.spend_minor), max(i.fx_rate), sum(i.spend_brand_minor), sum(i.impressions), sum(i.clicks), sum(i.link_clicks), sum(i.purchases), sum(i.purchase_value_minor), sum(i.purchase_value_brand_minor)
      from growth.insights_daily i where i.brand_id = ${ctx.brandId} and i.level = 'ad' and i.source = 'csv' and i.campaign_id = any(${[...camps.values()]})
      group by i.campaign_id, i.day
      on conflict (level, entity_id, day) do update set spend_minor = excluded.spend_minor, spend_brand_minor = excluded.spend_brand_minor, impressions = excluded.impressions, clicks = excluded.clicks,
        link_clicks = excluded.link_clicks, purchases = excluded.purchases, purchase_value_minor = excluded.purchase_value_minor, purchase_value_brand_minor = excluded.purchase_value_brand_minor, synced_at = now()
      where growth.insights_daily.source = 'csv'`;
  }
  res.campaigns = camps.size; res.ads = adsSeen.size;
  await tx`update growth.ad_accounts set last_synced_at = now(), status = case when status in ('awaiting_credentials', 'csv') then 'csv' else status end where id = ${accountId}`;
  await tx`insert into growth.sync_runs (brand_id, ad_account_id, provider, kind, status, rows_upserted, message, finished_at) values (${ctx.brandId}, ${accountId}, ${a.provider}, 'csv', ${res.errors.length ? 'partial' : 'ok'}, ${res.rows}, ${res.errors.length ? `${res.errors.length} row(s) skipped` : null}, now())`;
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'growth.csv.imported', entityType: 'ad_account', entityId: accountId, details: { rows: res.rows, errors: res.errors.length } });
  return res;
}

/** Manual / CSV account (no API). Status 'csv' says exactly what it is; it is never shown as connected. */
export async function createManualAccount(tx: Tx, ctx: { brandId: string; userId: string | null }, input: { provider: 'meta' | 'google_ads' | 'tiktok' | 'manual'; name: string; currency: string; fxToBrand?: string | null; externalId?: string | null }) {
  if (!/^[A-Z]{3}$/.test(input.currency)) throw new Error('Currency is a 3-letter code like PKR.');
  if (input.fxToBrand && !/^\d+(\.\d{1,10})?$/.test(input.fxToBrand)) throw new Error('Exchange rate must be a plain decimal like 75.5');
  const ext = input.externalId?.trim() || `CSV-${input.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 40)}`;
  const [a] = await tx`insert into growth.ad_accounts (brand_id, provider, external_id, name, currency, status, fx_to_brand) values (${ctx.brandId}, ${input.provider}, ${ext}, ${input.name.trim()}, ${input.currency}, 'csv', ${input.fxToBrand || null})
    on conflict (brand_id, provider, external_id) do update set name = excluded.name, fx_to_brand = excluded.fx_to_brand returning id`;
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'growth.account.manual_created', entityType: 'ad_account', entityId: a!.id });
  return a!.id as string;
}

/**
 * Order attribution import (e.g. a Shopify orders export with UTM / landing-page columns, or a sheet the team keeps).
 * Columns: order_number, utm_source, utm_medium, utm_campaign, utm_content (optional), discount_code (optional).
 * Matches Track orders by order number; maps utm_campaign to a campaign by its UTM name, external id or name.
 * Re-importing updates the same order (one attribution per order), so platform claims are never double counted.
 */
export async function importAttributionCsv(tx: Tx, ctx: { brandId: string; userId: string | null }, text: string) {
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_') });
  if (!(parsed.meta.fields ?? []).includes('order_number')) throw new Error('Missing column: order_number');
  const camps = await tx`select id, channel, lower(coalesce(utm_campaign, '')) as utm, lower(external_id) as ext, lower(name) as name from growth.campaigns where brand_id = ${ctx.brandId}`;
  const res = { matched: 0, unmatched: 0, errors: [] as { line: number; message: string }[] };
  for (const [i, r] of parsed.data.entries()) {
    const num = (r.order_number ?? '').trim();
    if (!num) continue;
    const [o] = await tx`select id from track.orders where brand_id = ${ctx.brandId} and not is_demo and order_number_normalized = lower(regexp_replace(${num}, '[^A-Za-z0-9]', '', 'g'))`;
    if (!o) { res.unmatched++; continue; }
    const src = (r.utm_source ?? '').toLowerCase(), med = (r.utm_medium ?? '').toLowerCase(), uc = (r.utm_campaign ?? '').toLowerCase().trim();
    if ([uc, r.utm_content, r.discount_code].some((v) => v && containsPii(v))) { res.errors.push({ line: i + 2, message: 'Personal data in UTM fields: row skipped' }); continue; }
    const camp = uc ? camps.find((c) => c.utm === uc || c.ext === uc || c.name === uc) : undefined;
    const channel = camp ? camp.channel === 'other' ? 'unknown' : camp.channel
      : /facebook|instagram|^fb|^ig|meta/.test(src) ? (/(cpc|paid|ads?)/.test(med) ? 'meta' : 'organic_social')
      : /google/.test(src) ? (/(cpc|paid|ppc)/.test(med) ? 'google_ads' : 'organic_search')
      : /tiktok/.test(src) ? 'tiktok' : /email|klaviyo|newsletter/.test(src + med) ? 'email' : /influenc|creator/.test(src + med) ? 'influencer' : src ? 'referral' : r.discount_code ? 'influencer' : 'direct';
    await tx`insert into growth.order_attribution (order_id, brand_id, channel, campaign_id, utm_source, utm_medium, utm_campaign, utm_content, discount_code, method)
      values (${o.id}, ${ctx.brandId}, ${channel}, ${camp?.id ?? null}, ${src || null}, ${med || null}, ${uc || null}, ${r.utm_content || null}, ${r.discount_code || null}, ${uc ? 'utm' : r.discount_code ? 'discount_code' : 'utm'})
      on conflict (order_id) do update set channel = excluded.channel, campaign_id = excluded.campaign_id, utm_source = excluded.utm_source, utm_medium = excluded.utm_medium, utm_campaign = excluded.utm_campaign,
        utm_content = excluded.utm_content, discount_code = excluded.discount_code, method = excluded.method`;
    res.matched++;
  }
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'growth.attribution.imported', details: res as never });
  return res;
}

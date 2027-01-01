/**
 * Ad-level Meta results delivered by a collector (e.g. a reporting connector) instead of our own API connection.
 * Same tables and keys as the Meta sync, stored as source 'csv', and never replaces a day the real API delivered.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { parseMoney } from '@/modules/profit/money';
import { roundDecimal } from './meta';

const n = z.number().int().nonnegative().nullish().transform((v) => v ?? null);
const amount = z.string().regex(/^\d+(\.\d+)?$/);
export const AdRowSchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), campaignId: z.string().min(1).max(40), campaignName: z.string().min(1).max(300), adSetId: z.string().min(1).max(40), adSetName: z.string().min(1).max(300),
  adId: z.string().min(1).max(40), adName: z.string().min(1).max(300), spend: amount, impressions: z.number().int().nonnegative(), reach: n, clicks: n, linkClicks: n, landingPageViews: n, addToCart: n, initiateCheckout: n,
  purchases: z.number().nonnegative().nullish().transform((v) => v ?? 0), purchaseValue: amount.nullish().transform((v) => v ?? '0'), plays: n, views3s: n, thruplays: n, p25: n, p50: n, p75: n, p100: n,
});

export async function importAdRows(tx: Tx, brandId: string, acc: { externalId: string; name: string; currency: string }, rows: z.output<typeof AdRowSchema>[]) {
  const [st] = await tx`select currency from growth.settings where brand_id = ${brandId}`;
  if (!st) throw new Error('Madvert Growth is not set up for this brand yet.');
  const [a] = await tx`insert into growth.ad_accounts (brand_id, provider, external_id, name, currency, status) values (${brandId}, 'meta', ${acc.externalId}, ${acc.name}, ${acc.currency}, 'csv')
    on conflict (brand_id, provider, external_id) do update set name = excluded.name returning id, fx_to_brand, status`;
  const fx = acc.currency === (st.currency as string).trim() ? '1' : a!.fx_to_brand ? String(a!.fx_to_brand) : null;
  if (!fx) throw new Error(`Set the ${acc.currency} to ${st.currency} exchange rate for this account first.`);
  const camps = new Map<string, string>(), sets = new Map<string, string>(), ads = new Map<string, string>();
  for (const r of rows) {
    let c = camps.get(r.campaignId);
    if (!c) { const [x] = await tx`insert into growth.campaigns (brand_id, ad_account_id, external_id, name, channel) values (${brandId}, ${a!.id}, ${r.campaignId}, ${r.campaignName}, 'meta') on conflict (ad_account_id, external_id) do update set name = excluded.name, updated_at = now() returning id`; c = x!.id as string; camps.set(r.campaignId, c); }
    let s = sets.get(r.adSetId);
    if (!s) { const [x] = await tx`insert into growth.ad_sets (brand_id, campaign_id, external_id, name) values (${brandId}, ${c}, ${r.adSetId}, ${r.adSetName}) on conflict (campaign_id, external_id) do update set name = excluded.name returning id`; s = x!.id as string; sets.set(r.adSetId, s); }
    let ad = ads.get(r.adId);
    if (!ad) { const [x] = await tx`insert into growth.ads (brand_id, campaign_id, ad_set_id, external_id, name) values (${brandId}, ${c}, ${s}, ${r.adId}, ${r.adName}) on conflict (campaign_id, external_id) do update set name = excluded.name, ad_set_id = excluded.ad_set_id returning id`; ad = x!.id as string; ads.set(r.adId, ad); }
    const spend = parseMoney(roundDecimal(r.spend, acc.currency), acc.currency), value = parseMoney(roundDecimal(r.purchaseValue, acc.currency), acc.currency), conv = (m: number) => Math.round(m * Number(fx));
    await tx`insert into growth.insights_daily (brand_id, level, entity_id, campaign_id, day, source, currency, spend_minor, fx_rate, spend_brand_minor, impressions, reach, clicks, link_clicks, landing_page_views, add_to_cart, initiate_checkout,
        purchases, purchase_value_minor, purchase_value_brand_minor, video_plays, video_3s, thruplays, video_p25, video_p50, video_p75, video_p100)
      values (${brandId}, 'ad', ${ad}, ${c}, ${r.day}, 'csv', ${acc.currency}, ${spend}, ${fx}, ${conv(spend)}, ${r.impressions}, ${r.reach}, ${r.clicks ?? 0}, ${r.linkClicks ?? 0}, ${r.landingPageViews}, ${r.addToCart}, ${r.initiateCheckout},
        ${r.purchases}, ${value}, ${conv(value)}, ${r.plays}, ${r.views3s}, ${r.thruplays}, ${r.p25}, ${r.p50}, ${r.p75}, ${r.p100})
      on conflict (level, entity_id, day) do update set spend_minor = excluded.spend_minor, fx_rate = excluded.fx_rate, spend_brand_minor = excluded.spend_brand_minor, impressions = excluded.impressions, reach = excluded.reach, clicks = excluded.clicks, link_clicks = excluded.link_clicks,
        landing_page_views = excluded.landing_page_views, add_to_cart = excluded.add_to_cart, initiate_checkout = excluded.initiate_checkout, purchases = excluded.purchases, purchase_value_minor = excluded.purchase_value_minor, purchase_value_brand_minor = excluded.purchase_value_brand_minor,
        video_plays = excluded.video_plays, video_3s = excluded.video_3s, thruplays = excluded.thruplays, video_p25 = excluded.video_p25, video_p50 = excluded.video_p50, video_p75 = excluded.video_p75, video_p100 = excluded.video_p100, synced_at = now()
      where growth.insights_daily.source <> 'api'`;
  }
  if (camps.size) await tx`insert into growth.insights_daily (brand_id, level, entity_id, campaign_id, day, source, currency, spend_minor, fx_rate, spend_brand_minor, impressions, clicks, link_clicks, landing_page_views, add_to_cart, initiate_checkout, purchases, purchase_value_minor, purchase_value_brand_minor, video_plays, video_3s, thruplays, video_p25, video_p50, video_p75, video_p100)
      select ${brandId}, 'campaign', campaign_id, campaign_id, day, 'csv', max(currency), sum(spend_minor), max(fx_rate), sum(spend_brand_minor), sum(impressions), sum(clicks), sum(link_clicks), sum(landing_page_views), sum(add_to_cart), sum(initiate_checkout), sum(purchases), sum(purchase_value_minor), sum(purchase_value_brand_minor),
        sum(video_plays), sum(video_3s), sum(thruplays), sum(video_p25), sum(video_p50), sum(video_p75), sum(video_p100)
      from growth.insights_daily where brand_id = ${brandId} and level = 'ad' and campaign_id = any(${[...camps.values()]}) and day = any(${[...new Set(rows.map((r) => r.day))]}::date[]) group by campaign_id, day
      on conflict (level, entity_id, day) do update set spend_minor = excluded.spend_minor, spend_brand_minor = excluded.spend_brand_minor, impressions = excluded.impressions, clicks = excluded.clicks, link_clicks = excluded.link_clicks, landing_page_views = excluded.landing_page_views, add_to_cart = excluded.add_to_cart,
        initiate_checkout = excluded.initiate_checkout, purchases = excluded.purchases, purchase_value_minor = excluded.purchase_value_minor, purchase_value_brand_minor = excluded.purchase_value_brand_minor, video_plays = excluded.video_plays, video_3s = excluded.video_3s, thruplays = excluded.thruplays,
        video_p25 = excluded.video_p25, video_p50 = excluded.video_p50, video_p75 = excluded.video_p75, video_p100 = excluded.video_p100, synced_at = now()
      where growth.insights_daily.source <> 'api'`;
  await tx`update growth.ad_accounts set last_synced_at = now() where id = ${a!.id}`;
  return { rows: rows.length, ads: ads.size, campaigns: camps.size };
}

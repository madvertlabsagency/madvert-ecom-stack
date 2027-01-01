/**
 * Collector input. Two kinds: a competitor's public ads, and our own daily Meta results (handed to Growth, which owns
 * them). Every value is validated, runs are logged, and sending the same data twice changes nothing.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { sha256 } from '@/core/crypto';
import { importAdRows, AdRowSchema } from '@/modules/growth/providers/rows';
import { conceptKey, cut, tagAd } from './rules';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (n: number) => z.string().nullish().transform((v) => (v ? cut(v.trim(), n) : '') || null);
const https = z.string().nullish().transform((v) => (v && /^https:\/\/[^\s"'<>]+$/i.test(v) && v.length <= 1500 ? v : null));
const format = z.enum(['image', 'video', 'carousel', 'other']).catch('other');

export const CompetitorSchema = z.object({
  kind: z.literal('competitor'), source: z.string().min(1).max(40),
  /** The last day the source itself checked this brand, which can be days before the collection. */
  asOf: day,
  competitor: z.object({ pageId: z.string().regex(/^\d{5,25}$/), name: z.string().min(1).max(160), domain: text(120), logoUrl: https, followers: z.number().int().nonnegative().nullish() }),
  /** Ids of every ad running now. Ads we hold as running that are missing here are marked stopped. */
  activeIds: z.array(z.string().max(40)).max(5000).optional(),
  ads: z.array(z.object({
    id: z.string().regex(/^\d{5,25}$/), format, status: z.enum(['active', 'inactive']), launchedOn: day, pausedOn: day.nullish(), seenOn: day.nullish(), rank: z.number().int().positive().nullish(),
    headline: text(200), text: z.string().nullish(), cta: text(40), landingUrl: https, mediaUrl: https, thumbUrl: https, partner: text(120),
  })).max(500),
});
export const OwnSchema = z.object({
  kind: z.literal('own'), source: z.string().min(1).max(40),
  account: z.object({ id: z.string().regex(/^(act_)?\d{5,25}$/), name: z.string().min(1).max(160), currency: z.string().regex(/^[A-Z]{3}$/) }),
  rows: z.array(AdRowSchema).max(5000),
  creatives: z.array(z.object({ adId: z.string().max(40), creativeId: text(40), format, headline: text(200), body: text(4000), landingUrl: https, thumbUrl: https, launchedOn: day.nullish(), delivery: text(60) })).max(1000).default([]),
});
export const IngestSchema = z.discriminatedUnion('kind', [CompetitorSchema, OwnSchema]);

/** The brand a collector key belongs to, or null. */
export async function brandForKey(tx: Tx, key: string): Promise<string | null> {
  if (!/^lens_[\w-]{40,60}$/.test(key)) return null;
  const [k] = await tx`update lens.ingest_keys set last_used_at = now() where key_hash = ${sha256(key)} and revoked_at is null returning brand_id`;
  return (k?.brand_id as string) ?? null;
}

export async function ingestCompetitor(tx: Tx, brandId: string, d: z.output<typeof CompetitorSchema>) {
  const c = d.competitor;
  // A brand somebody asked for by name or website is completed by its first collection.
  await tx`update lens.competitors set page_id = ${c.pageId} where id = (select id from lens.competitors where brand_id = ${brandId} and page_id is null
      and (lower(name) = lower(${c.name}) or (domain is not null and lower(domain) = lower(${c.domain}))) and not exists (select 1 from lens.competitors x where x.brand_id = ${brandId} and x.page_id = ${c.pageId}) limit 1)`;
  const [comp] = await tx`insert into lens.competitors (brand_id, page_id, name, domain, logo_url, followers, status, source, last_synced_at, data_through)
    values (${brandId}, ${c.pageId}, ${c.name}, ${c.domain}, ${c.logoUrl}, ${c.followers ?? null}, 'tracking', ${d.source}, now(), ${d.asOf})
    on conflict (brand_id, page_id) do update set name = excluded.name, domain = coalesce(excluded.domain, lens.competitors.domain), logo_url = coalesce(excluded.logo_url, lens.competitors.logo_url),
      followers = coalesce(excluded.followers, lens.competitors.followers), status = case when lens.competitors.status = 'paused' then 'paused' else 'tracking' end, source = excluded.source, last_synced_at = now(), data_through = greatest(excluded.data_through, lens.competitors.data_through)
    returning id`;
  const id = comp!.id as string;
  const rows = [...new Map(d.ads.map((a) => [a.id, a])).values()].map((a) => {
    const t = tagAd({ text: a.text, headline: a.headline, landingUrl: a.landingUrl });
    const paused = a.status === 'inactive' ? a.pausedOn ?? d.asOf : null;
    const seen = a.seenOn && a.seenOn < d.asOf ? a.seenOn : d.asOf, last = paused ?? seen;
    return { external_id: a.id, format: a.format, status: a.status, launched_on: a.launchedOn, paused_on: paused && paused < a.launchedOn ? a.launchedOn : paused, last_seen_on: last < a.launchedOn ? a.launchedOn : last, rank: a.status === 'active' ? a.rank ?? null : null,
      headline: a.headline, excerpt: cut((a.text ?? '').replace(/\s+/g, ' ').trim(), 160) || null, cta: a.cta, landing_url: a.landingUrl, media_url: a.mediaUrl, thumb_url: a.thumbUrl, partner: a.partner, concept: conceptKey(a.text, a.headline), ...t };
  });
  if (rows.length) {
    await tx`insert into lens.competitor_ads (brand_id, competitor_id, external_id, format, status, launched_on, paused_on, last_seen_on, rank, headline, excerpt, cta, landing_url, media_url, thumb_url, partner, concept, hook, angle, offer, language, product)
      select ${brandId}, ${id}, x.external_id, x.format, x.status, x.launched_on, x.paused_on, x.last_seen_on, x.rank, x.headline, x.excerpt, x.cta, x.landing_url, x.media_url, x.thumb_url, x.partner, x.concept, x.hook, x.angle, x.offer, x.language, x.product
      from jsonb_to_recordset(${tx.json(rows as never)}) as x(external_id text, format text, status text, launched_on date, paused_on date, last_seen_on date, rank int, headline text, excerpt text, cta text, landing_url text, media_url text, thumb_url text, partner text, concept text, hook text, angle text, offer text, language text, product text)
      on conflict (competitor_id, external_id) do update set format = excluded.format, status = excluded.status, paused_on = excluded.paused_on, last_seen_on = greatest(excluded.last_seen_on, lens.competitor_ads.launched_on), rank = excluded.rank,
        headline = excluded.headline, excerpt = excluded.excerpt, cta = excluded.cta, landing_url = excluded.landing_url, media_url = coalesce(excluded.media_url, lens.competitor_ads.media_url), thumb_url = coalesce(excluded.thumb_url, lens.competitor_ads.thumb_url),
        partner = excluded.partner, concept = excluded.concept, hook = excluded.hook, angle = excluded.angle, offer = excluded.offer, language = excluded.language, product = excluded.product, updated_at = now()`;
    await tx`insert into lens.sightings (brand_id, ad_id, day, rank) select ${brandId}, id, ${d.asOf}, rank from lens.competitor_ads where competitor_id = ${id} and status = 'active' and external_id = any(${rows.map((r) => r.external_id)})
      on conflict (ad_id, day) do update set rank = excluded.rank`;
  }
  let stopped = 0;
  // An empty list is far more often a failed collection than an advertiser stopping everything, so it stops nothing.
  if (d.activeIds?.length) {
    const r = await tx`update lens.competitor_ads set status = 'inactive', paused_on = greatest(${d.asOf}::date, launched_on), rank = null, updated_at = now()
      where competitor_id = ${id} and status = 'active' and not (external_id = any(${d.activeIds})) returning id`;
    stopped = r.length;
  }
  await tx`insert into lens.runs (brand_id, source, kind, subject, status, rows, message) values (${brandId}, ${d.source}, 'competitor', ${c.name}, 'ok', ${rows.length}, ${stopped ? `${stopped} ads stopped` : null})`;
  return { competitorId: id, ads: rows.length, stopped };
}

export async function saveOwnCreatives(tx: Tx, brandId: string, accountExternalId: string, list: z.output<typeof OwnSchema>['creatives']) {
  for (const c of list) {
    const t = tagAd({ text: c.body, headline: c.headline, landingUrl: c.landingUrl });
    await tx`insert into lens.own_ads (ad_id, brand_id, creative_external_id, format, headline, body, landing_url, thumb_url, launched_on, delivery, hook, angle, offer, language)
      select a.id, ${brandId}, ${c.creativeId}, ${c.format}, ${c.headline}, ${c.body}, ${c.landingUrl}, ${c.thumbUrl}, ${c.launchedOn ?? null}, ${c.delivery}, ${t.hook}, ${t.angle}, ${t.offer}, ${t.language}
        from growth.ads a join growth.campaigns k on k.id = a.campaign_id join growth.ad_accounts g on g.id = k.ad_account_id
       where a.brand_id = ${brandId} and a.external_id = ${c.adId} and g.external_id = ${accountExternalId}
      on conflict (ad_id) do update set creative_external_id = excluded.creative_external_id, format = excluded.format, headline = excluded.headline, body = excluded.body, landing_url = coalesce(excluded.landing_url, lens.own_ads.landing_url),
        thumb_url = coalesce(excluded.thumb_url, lens.own_ads.thumb_url), launched_on = coalesce(excluded.launched_on, lens.own_ads.launched_on), delivery = excluded.delivery, hook = excluded.hook, angle = excluded.angle, offer = excluded.offer, language = excluded.language, updated_at = now()`;
  }
}

export async function ingestOwn(tx: Tx, brandId: string, d: z.output<typeof OwnSchema>) {
  const act = `act_${d.account.id.replace(/^act_/, '')}`;
  const r = await importAdRows(tx, brandId, { externalId: act, name: d.account.name, currency: d.account.currency }, d.rows);
  await saveOwnCreatives(tx, brandId, act, d.creatives);
  await tx`insert into lens.runs (brand_id, source, kind, subject, status, rows) values (${brandId}, ${d.source}, 'own', ${d.account.name}, 'ok', ${r.rows})`;
  return r;
}

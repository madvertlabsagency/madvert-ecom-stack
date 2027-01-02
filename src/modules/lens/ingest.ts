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
  competitor: z.object({ pageId: z.string().regex(/^\d{5,25}$/), name: z.string().min(1).max(160), domain: text(120), logoUrl: https, followers: z.number().int().nonnegative().nullish(), industry: text(60), motionId: text(40),
    /** Only used when the brand is new here: a followed rival, or a brand from another niche kept for ideas. */
    kind: z.enum(['competitor', 'inspiration']).default('competitor') }),
  /** Ids of every ad running now. Ads we hold as running that are missing here are marked stopped. */
  activeIds: z.array(z.string().max(40)).max(5000).optional(),
  ads: z.array(z.object({
    id: z.string().regex(/^\d{5,25}$/), format, status: z.enum(['active', 'inactive']), launchedOn: day, pausedOn: day.nullish(), seenOn: day.nullish(), rank: z.number().int().positive().nullish(),
    headline: text(200), text: z.string().nullish(), cta: text(40), landingUrl: https, mediaUrl: https, thumbUrl: https, sourceRef: text(40), durationS: z.number().positive().max(36000).nullish(),
    /** The page that ran the ad together with the brand, when it is not the brand itself. */
    creator: text(120),
  })).max(500),
});
/** Timed speech of videos that are already stored. `segments: []` means the source found no speech. */
export const TranscriptSchema = z.object({ kind: z.literal('transcripts'), source: z.string().min(1).max(40),
  items: z.array(z.object({ id: z.string().regex(/^\d{5,25}$/), segments: z.array(z.object({ s: z.number().nonnegative(), e: z.number().nonnegative(), t: z.string().min(1).max(2000) })).max(600) })).max(200) });
/** Public facts that are the same for every project: brands to follow, and creators with the page each figure came from. */
export const PublicSchema = z.object({ kind: z.literal('public'), source: z.string().min(1).max(40), checkedOn: day,
  brands: z.array(z.object({ motionId: text(40), pageId: text(25), name: z.string().min(1).max(160), domain: text(120), logoUrl: https, industry: text(60), country: text(40), followers: z.number().int().nonnegative().nullish(), active: z.number().int().nonnegative().nullish(), total: z.number().int().nonnegative().nullish() })).max(1000).default([]),
  creators: z.array(z.object({ handle: z.string().toLowerCase().regex(/^[a-z0-9._]{1,40}$/), name: text(120), city: text(60), country: text(60), niches: z.array(z.string().max(30)).max(8), followers: z.number().int().nonnegative().nullish(), engagement: z.number().min(0).max(1000).nullish(), reelPlays: z.number().int().nonnegative().nullish(), sourceUrl: https, checkedOn: day })).max(1000).default([]) });
export const OwnSchema = z.object({
  kind: z.literal('own'), source: z.string().min(1).max(40),
  account: z.object({ id: z.string().regex(/^(act_)?\d{5,25}$/), name: z.string().min(1).max(160), currency: z.string().regex(/^[A-Z]{3}$/) }),
  rows: z.array(AdRowSchema).max(5000),
  creatives: z.array(z.object({ adId: z.string().max(40), creativeId: text(40), format, headline: text(200), body: text(4000), landingUrl: https, thumbUrl: https, launchedOn: day.nullish(), delivery: text(60), durationS: z.number().positive().max(36000).nullish() })).max(1000).default([]),
});
export const IngestSchema = z.discriminatedUnion('kind', [CompetitorSchema, OwnSchema, TranscriptSchema, PublicSchema]);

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
  const [comp] = await tx`insert into lens.competitors (brand_id, page_id, name, domain, logo_url, followers, status, source, last_synced_at, data_through, kind, industry, motion_id)
    values (${brandId}, ${c.pageId}, ${c.name}, ${c.domain}, ${c.logoUrl}, ${c.followers ?? null}, 'tracking', ${d.source}, now(), ${d.asOf}, ${c.kind}, ${c.industry}, ${c.motionId})
    on conflict (brand_id, page_id) do update set name = excluded.name, domain = coalesce(excluded.domain, lens.competitors.domain), logo_url = coalesce(excluded.logo_url, lens.competitors.logo_url),
      followers = coalesce(excluded.followers, lens.competitors.followers), status = case when lens.competitors.status = 'paused' then 'paused' else 'tracking' end, source = excluded.source, industry = coalesce(excluded.industry, lens.competitors.industry), motion_id = coalesce(excluded.motion_id, lens.competitors.motion_id), last_synced_at = now(), data_through = greatest(excluded.data_through, lens.competitors.data_through)
    returning id`;
  const id = comp!.id as string;
  const rows = [...new Map(d.ads.map((a) => [a.id, a])).values()].map((a) => {
    const t = tagAd({ text: a.text, headline: a.headline, landingUrl: a.landingUrl });
    const paused = a.status === 'inactive' ? a.pausedOn ?? d.asOf : null;
    const seen = a.seenOn && a.seenOn < d.asOf ? a.seenOn : d.asOf, last = paused ?? seen;
    return { external_id: a.id, format: a.format, status: a.status, launched_on: a.launchedOn, paused_on: paused && paused < a.launchedOn ? a.launchedOn : paused, last_seen_on: last < a.launchedOn ? a.launchedOn : last, rank: a.status === 'active' ? a.rank ?? null : null,
      headline: a.headline, excerpt: cut((a.text ?? '').replace(/\s+/g, ' ').trim(), 160) || null, cta: a.cta, landing_url: a.landingUrl, media_url: a.mediaUrl, thumb_url: a.thumbUrl, body: cut((a.text ?? '').trim(), 8000) || null, source_ref: a.sourceRef, duration_s: a.durationS ?? null, creator: a.creator && a.creator.toLowerCase() !== c.name.toLowerCase() ? a.creator : null, concept: conceptKey(a.text, a.headline), ...t };
  });
  if (rows.length) {
    await tx`insert into lens.competitor_ads (brand_id, competitor_id, external_id, format, status, launched_on, paused_on, last_seen_on, rank, headline, excerpt, cta, landing_url, media_url, thumb_url, body, source_ref, duration_s, creator, concept, hook, angle, offer, language, product)
      select ${brandId}, ${id}, x.external_id, x.format, x.status, x.launched_on, x.paused_on, x.last_seen_on, x.rank, x.headline, x.excerpt, x.cta, x.landing_url, x.media_url, x.thumb_url, x.body, x.source_ref, x.duration_s, x.creator, x.concept, x.hook, x.angle, x.offer, x.language, x.product
      from jsonb_to_recordset(${tx.json(rows as never)}) as x(external_id text, format text, status text, launched_on date, paused_on date, last_seen_on date, rank int, headline text, excerpt text, cta text, landing_url text, media_url text, thumb_url text, body text, source_ref text, duration_s numeric, creator text, concept text, hook text, angle text, offer text, language text, product text)
      on conflict (competitor_id, external_id) do update set format = excluded.format, status = excluded.status, paused_on = excluded.paused_on, last_seen_on = greatest(excluded.last_seen_on, lens.competitor_ads.launched_on), rank = excluded.rank,
        headline = excluded.headline, excerpt = excluded.excerpt, cta = excluded.cta, landing_url = excluded.landing_url, media_url = case when lens.competitor_ads.media_kept then lens.competitor_ads.media_url else coalesce(excluded.media_url, lens.competitor_ads.media_url) end, thumb_url = case when lens.competitor_ads.media_kept then lens.competitor_ads.thumb_url else coalesce(excluded.thumb_url, lens.competitor_ads.thumb_url) end,
        body = coalesce(excluded.body, lens.competitor_ads.body), source_ref = coalesce(excluded.source_ref, lens.competitor_ads.source_ref), duration_s = coalesce(excluded.duration_s, lens.competitor_ads.duration_s), creator = coalesce(excluded.creator, lens.competitor_ads.creator), concept = excluded.concept, hook = excluded.hook, angle = excluded.angle, offer = excluded.offer, language = excluded.language, product = excluded.product, updated_at = now()`;
    await tx`insert into lens.sightings (brand_id, ad_id, day, rank) select ${brandId}, id, ${d.asOf}, rank from lens.competitor_ads where competitor_id = ${id} and status = 'active' and external_id = any(${rows.map((r) => r.external_id)})
      on conflict (ad_id, day) do update set rank = excluded.rank`;
  }
  let stopped = 0;
  // An empty list is far more often a failed collection than an advertiser stopping everything, so it stops nothing.
  if (d.activeIds?.length) {
    const r = await tx`update lens.competitor_ads set status = 'inactive', paused_on = greatest(last_seen_on, launched_on), rank = null, updated_at = now()
      where competitor_id = ${id} and status = 'active' and not (external_id = any(${d.activeIds})) returning id`;
    stopped = r.length;
  }
  await tx`insert into lens.runs (brand_id, source, kind, subject, status, rows, message) values (${brandId}, ${d.source}, 'competitor', ${c.name}, 'ok', ${rows.length}, ${stopped ? `${stopped} ads stopped` : null})`;
  return { competitorId: id, ads: rows.length, stopped };
}

export async function saveOwnCreatives(tx: Tx, brandId: string, accountExternalId: string, list: z.output<typeof OwnSchema>['creatives']) {
  for (const c of list) {
    const t = tagAd({ text: c.body, headline: c.headline, landingUrl: c.landingUrl });
    await tx`insert into lens.own_ads (ad_id, brand_id, creative_external_id, format, headline, body, landing_url, thumb_url, launched_on, delivery, duration_s, hook, angle, offer, language)
      select a.id, ${brandId}, ${c.creativeId}, ${c.format}, ${c.headline}, ${c.body}, ${c.landingUrl}, ${c.thumbUrl}, ${c.launchedOn ?? null}, ${c.delivery}, ${c.durationS ?? null}, ${t.hook}, ${t.angle}, ${t.offer}, ${t.language}
        from growth.ads a join growth.campaigns k on k.id = a.campaign_id join growth.ad_accounts g on g.id = k.ad_account_id
       where a.brand_id = ${brandId} and a.external_id = ${c.adId} and g.external_id = ${accountExternalId}
      on conflict (ad_id) do update set creative_external_id = excluded.creative_external_id, format = excluded.format, headline = excluded.headline, body = excluded.body, landing_url = coalesce(excluded.landing_url, lens.own_ads.landing_url),
        thumb_url = coalesce(excluded.thumb_url, lens.own_ads.thumb_url), launched_on = coalesce(excluded.launched_on, lens.own_ads.launched_on), delivery = excluded.delivery, duration_s = coalesce(excluded.duration_s, lens.own_ads.duration_s), hook = excluded.hook, angle = excluded.angle, offer = excluded.offer, language = excluded.language, updated_at = now()`;
  }
}

export async function ingestOwn(tx: Tx, brandId: string, d: z.output<typeof OwnSchema>) {
  const act = `act_${d.account.id.replace(/^act_/, '')}`;
  const r = await importAdRows(tx, brandId, { externalId: act, name: d.account.name, currency: d.account.currency }, d.rows);
  await saveOwnCreatives(tx, brandId, act, d.creatives);
  await tx`insert into lens.runs (brand_id, source, kind, subject, status, rows) values (${brandId}, ${d.source}, 'own', ${d.account.name}, 'ok', ${r.rows})`;
  return r;
}

/** Saves transcripts for every project that holds the same public ad, so nobody waits for it twice. */
export async function ingestTranscripts(tx: Tx, brandId: string, d: z.output<typeof TranscriptSchema>) {
  let n = 0;
  for (const i of d.items) {
    const r = await tx`update lens.competitor_ads set transcript = ${i.segments.length ? tx.json(i.segments as never) : null}, transcript_state = ${i.segments.length ? 'ready' : 'no_speech'}, updated_at = now() where external_id = ${i.id} returning id`;
    n += r.length;
  }
  await tx`insert into lens.runs (brand_id, source, kind, subject, status, rows) values (${brandId}, ${d.source}, 'transcripts', 'Video transcripts', 'ok', ${n})`;
  return { transcripts: n };
}
export async function ingestPublic(tx: Tx, brandId: string, d: z.output<typeof PublicSchema>) {
  for (const b of d.brands) {
    if (!b.motionId) continue;
    await tx`insert into lens.directory (motion_id, page_id, name, domain, logo_url, industry, country, followers, active_ads, total_ads, source, checked_on)
      values (${b.motionId}, ${b.pageId}, ${b.name}, ${b.domain}, ${b.logoUrl}, ${b.industry}, ${b.country}, ${b.followers ?? null}, ${b.active ?? null}, ${b.total ?? null}, ${d.source}, ${d.checkedOn})
      on conflict (motion_id) do update set page_id = coalesce(excluded.page_id, lens.directory.page_id), name = excluded.name, domain = coalesce(excluded.domain, lens.directory.domain), logo_url = coalesce(excluded.logo_url, lens.directory.logo_url), industry = coalesce(excluded.industry, lens.directory.industry),
        country = coalesce(excluded.country, lens.directory.country), followers = coalesce(excluded.followers, lens.directory.followers), active_ads = coalesce(excluded.active_ads, lens.directory.active_ads), total_ads = coalesce(excluded.total_ads, lens.directory.total_ads), checked_on = excluded.checked_on`;
  }
  for (const c of d.creators) await tx`insert into lens.creators (brand_id, handle, name, city, country, niches, followers, engagement, reel_plays, source, source_url, checked_on)
      values (null, ${c.handle}, ${c.name}, ${c.city}, ${c.country}, ${c.niches}, ${c.followers ?? null}, ${c.engagement ?? null}, ${c.reelPlays ?? null}, ${d.source}, ${c.sourceUrl}, ${c.checkedOn})
      on conflict (brand_id, handle) do update set name = coalesce(excluded.name, lens.creators.name), city = coalesce(excluded.city, lens.creators.city), niches = (select array_agg(distinct x) from unnest(lens.creators.niches || excluded.niches) x),
        followers = excluded.followers, engagement = excluded.engagement, reel_plays = excluded.reel_plays, source = excluded.source, source_url = excluded.source_url, checked_on = excluded.checked_on`;
  await tx`insert into lens.runs (brand_id, source, kind, subject, status, rows) values (${brandId}, ${d.source}, 'public', 'Brands and creators', 'ok', ${d.brands.length + d.creators.length})`;
  return { brands: d.brands.length, creators: d.creators.length };
}

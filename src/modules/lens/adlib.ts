/**
 * Where competitor ads come from when somebody presses "Get new ads". Meta's own Ad Library API returns commercial ads only when
 * they reached the EU, so a data service that reads the public Ad Library is used. Only AdSource is known to the rest of the app:
 * another service needs its own createX() here and nothing else.
 *
 * ScrapeCreators, built from its official OpenAPI file (https://docs.scrapecreators.com/openapi.json, read 2 January 2027):
 *   GET  /v1/account/credit-balance                    free, { creditCount }
 *   GET  /v1/facebook/adLibrary/search/companies       ?query=  -> { searchResults: [{ page_id, name, ig_username, likes, image_uri }] }
 *   GET|POST /v1/facebook/adLibrary/company/ads        pageId, status, country, sort_by, cursor -> { results, cursor, credits_charged }
 *   GET  /v1/facebook/adLibrary/ad/transcript          ?id=     -> { data: { transcript, transcript_available } }
 * The key travels in the x-api-key header only.
 */
import { z } from 'zod';

export interface FoundAd { id: string; format: string; status: 'active' | 'inactive'; launchedOn: string; pausedOn?: string; seenOn?: string; rank?: number; headline?: string; text?: string; cta?: string; landingUrl?: string; mediaUrl?: string; thumbUrl?: string }
export interface FoundBrand { name?: string; logoUrl?: string; ads: FoundAd[]; complete: boolean; credits: number }
export interface AdSource {
  name: string;
  balance(): Promise<number>;
  findPage(name: string): Promise<{ page: { id: string; name: string } | null; credits: number }>;
  brandAds(pageId: string, today: string, most?: number): Promise<FoundBrand>;
  /** null text: nobody speaks, or the service has none. */
  transcript(adId: string): Promise<{ text: string | null; credits: number }>;
}
/** 'key': the service refused the key. 'credits': the prepaid credits are used up. */
export class SourceError extends Error { constructor(message: string, public kind: 'key' | 'credits' | 'other') { super(message); } }

const str = z.string().nullish().catch(null), url = str;
const Video = z.object({ video_hd_url: url, video_sd_url: url, video_preview_image_url: url }).partial();
const Image = z.object({ original_image_url: url, resized_image_url: url }).partial();
const list = <T extends z.ZodType>(x: T) => z.array(x).nullish().catch([]).transform((v) => v ?? []);
const Ad = z.object({ ad_archive_id: z.coerce.string().regex(/^\d{5,25}$/), is_active: z.boolean(), start_date: z.number(), end_date: z.number().nullish(), page_name: str,
  snapshot: z.object({ body: z.union([z.string(), z.object({ text: str })]).nullish().catch(null), title: str, cta_text: str, link_url: str, display_format: str, page_profile_picture_url: str,
    images: list(Image), videos: list(Video), cards: list(Video.extend(Image.shape).extend({ title: str, body: str, link_url: str, cta_text: str })) }) });
const day = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);
/** Catalogue ads carry fill-in marks such as {{product.name}} instead of words. */
const words = (...v: (string | null | undefined)[]) => v.find((x) => x?.trim() && !/^\s*\{\{[^}]*\}\}\s*$/.test(x)) ?? undefined;

export function toAd(raw: unknown, today: string, rank: number): { ad: FoundAd; page?: string | null; logo?: string | null } | null {
  const p = Ad.safeParse(raw);
  if (!p.success) return null;
  const a = p.data, s = a.snapshot, c = s.cards, v = s.videos[0] ?? c.find((x) => x.video_sd_url || x.video_hd_url), i = s.images[0] ?? c.find((x) => x.original_image_url || x.resized_image_url);
  const video = v && (v.video_sd_url || v.video_hd_url), many = c.length > 1 && !/^(DCO|VIDEO|IMAGE)$/.test(s.display_format ?? ''), launchedOn = day(a.start_date), ended = a.end_date ? day(a.end_date) : today;
  return { page: a.page_name, logo: s.page_profile_picture_url, ad: { id: a.ad_archive_id, format: many ? 'carousel' : video ? 'video' : i ? 'image' : 'other', status: a.is_active ? 'active' : 'inactive', launchedOn, ...(a.is_active ? { seenOn: today, rank } : { pausedOn: ended > today ? today : ended }),
    headline: words(s.title, ...c.map((x) => x.title)), text: words(typeof s.body === 'string' ? s.body : s.body?.text, ...c.map((x) => x.body)), cta: words(s.cta_text, ...c.map((x) => x.cta_text)), landingUrl: words(s.link_url, ...c.map((x) => x.link_url)),
    ...(video && !many ? { mediaUrl: video, thumbUrl: v.video_preview_image_url ?? undefined } : { mediaUrl: i?.resized_image_url || i?.original_image_url || undefined, thumbUrl: v?.video_preview_image_url ?? undefined }) } };
}

export function scrapeCreators(key: string, o: { fetch?: typeof fetch; base?: string; pages?: number } = {}): AdSource {
  const f = o.fetch ?? fetch, base = o.base ?? process.env.ADLIB_API_BASE_OVERRIDE ?? 'https://api.scrapecreators.com', maxPages = o.pages ?? 40;
  async function call(path: string, query: Record<string, string>, post = false) {
    let r: Response;
    try { r = await f(`${base}${path}${post ? '' : `?${new URLSearchParams(query)}`}`, { method: post ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(60_000), headers: { 'x-api-key': key, ...(post ? { 'content-type': 'application/json' } : {}) }, ...(post ? { body: JSON.stringify(query) } : {}) }); }
    catch { throw new SourceError('The ad service did not answer.', 'other'); }
    if (r.status === 401 || r.status === 403) throw new SourceError('The ad service refused the key. Save a new one in Settings.', 'key');
    if (r.status === 402) throw new SourceError('The credits of the ad service are used up.', 'credits');
    const b = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!r.ok || !b || b.success === false) throw new SourceError(`The ad service answered with an error (${r.status}).`, 'other');
    return b;
  }
  const paid = (b: Record<string, unknown>) => (typeof b.credits_charged === 'number' ? b.credits_charged : 1);
  return {
    name: 'ScrapeCreators',
    async balance() { const n = (await call('/v1/account/credit-balance', {})).creditCount; if (typeof n !== 'number') throw new SourceError('The ad service did not show a credit balance.', 'other'); return n; },
    async findPage(name) {
      const b = await call('/v1/facebook/adLibrary/search/companies', { query: name }), want = name.trim().toLowerCase();
      const hits = (Array.isArray(b.searchResults) ? b.searchResults : []).filter((x) => /^\d{5,25}$/.test(String(x?.page_id)) && String(x?.name ?? '').trim().toLowerCase() === want);
      // Two pages with the same name could be anybody, so a person has to decide.
      return { page: hits.length === 1 ? { id: String(hits[0].page_id), name: String(hits[0].name) } : null, credits: paid(b) };
    },
    async brandAds(pageId, today, most = maxPages) {
      const ads = new Map<string, FoundAd>(), q = { pageId, status: 'ACTIVE', country: 'ALL', sort_by: 'total_impressions' };
      let cursor = '', credits = 0, complete = false, broken = 0, name: string | undefined, logoUrl: string | undefined;
      for (let page = 0; page < Math.min(most, maxPages); page++) {
        const b = await call('/v1/facebook/adLibrary/company/ads', cursor ? { ...q, cursor } : q, !!cursor), rows = Array.isArray(b.results) ? b.results : [];
        credits += paid(b);
        for (const x of rows) { const t = toAd(x, today, ads.size + 1); if (!t) { broken++; continue; } name ??= t.page ?? undefined; logoUrl ??= t.logo ?? undefined; if (!ads.has(t.ad.id)) ads.set(t.ad.id, t.ad); }
        const next = typeof b.cursor === 'string' ? b.cursor : '';
        if (!next || next === cursor || !rows.length) { complete = !next; break; }
        cursor = next;
      }
      if (broken && !ads.size) throw new SourceError('The ad service changed its format, so nothing was saved.', 'other');
      return { name, logoUrl, ads: [...ads.values()], complete: complete && !broken, credits };
    },
    async transcript(adId) {
      const b = await call('/v1/facebook/adLibrary/ad/transcript', { id: adId }), d = b.data as { transcript?: unknown } | null, text = typeof d?.transcript === 'string' ? d.transcript.trim() : '';
      return { text: text || null, credits: text ? paid(b) : 0 };
    },
  };
}

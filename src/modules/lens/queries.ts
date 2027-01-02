import type { Tx } from '@/core/db';
import { addDaysIso } from '@/modules/growth/metrics';
import { addTotals, adSignal, awarenessOf, daysRun, emptyTotals, launchState, lengthKey, median, namePart, percentile, ratios, styleOf, type Awareness, type LaunchState, type Ratios, type Tier, type Totals } from './rules';

export interface LensSettings { winner_days: number; min_impressions: number; industry: string | null; setup_done: boolean; monthly_credits: number | null; credits_per_brand: number }
export async function lensSettings(tx: Tx, brandId: string): Promise<LensSettings> {
  const [s] = await tx<LensSettings[]>`select winner_days, min_impressions, industry, setup_done_at is not null as setup_done, monthly_credits, credits_per_brand from lens.settings where brand_id = ${brandId}`;
  return s ?? { winner_days: 30, min_impressions: 1000, industry: null, setup_done: false, monthly_credits: null, credits_per_brand: 10 };
}

// --- Competitors --------------------------------------------------------------------------------------------------
export interface Competitor { id: string; page_id: string | null; name: string; domain: string | null; logo_url: string | null; followers: number | null; status: string; source: string | null; last_synced_at: Date | null; data_through: string | null; kind: 'competitor' | 'inspiration'; industry: string | null; motion_id: string | null; ads: number }
export const competitors = (tx: Tx, brandId: string) => tx<Competitor[]>`select c.id, c.page_id, c.name, c.domain, c.logo_url, c.followers, c.status, c.source, c.last_synced_at, c.data_through::text, c.kind, c.industry, c.motion_id, (select count(*)::int from lens.competitor_ads a where a.competitor_id = c.id) as ads
  from lens.competitors c where c.brand_id = ${brandId} order by (c.status = 'paused'), c.name`;

export interface CompAd { id: string; competitor_id: string; competitor: string; external_id: string; format: string; status: string; launched_on: string; paused_on: string | null; last_seen_on: string; rank: number | null; headline: string | null; excerpt: string | null;
  cta: string | null; landing_url: string | null; media_url: string | null; thumb_url: string | null; partner: string | null; concept: string; hook: string; angle: string; offer: string; language: string; product: string | null; labels: string[]; through: string; creator: string | null; duration_s: number | null; transcript_state: string; kind: 'competitor' | 'inspiration'; industry: string | null; hit: boolean; awareness: Awareness; style: string;
  days: number; conceptAds: number; score: number; tier: Tier; reasons: string[] }

/** Every collected ad with its signal. Concept and rank context is always per brand, so a filter never changes a score. */
export async function competitorAds(tx: Tx, brandId: string, winnerDays: number, competitorId?: string, o: { q?: string; scope?: 'competitor' | 'inspiration' } = {}): Promise<CompAd[]> {
  const like = o.q?.trim() ? `%${o.q.trim().replace(/[\\%_]/g, '\\$&')}%` : null;
  const rows = await tx`select a.id, a.competitor_id, c.name as competitor, a.external_id, a.format, a.status, a.launched_on::text, a.paused_on::text, a.last_seen_on::text, a.rank, a.headline, a.excerpt, a.cta, a.landing_url, a.media_url, a.thumb_url, a.partner,
      a.concept, a.hook, a.angle, a.offer, a.language, a.product, a.labels, a.creator, a.duration_s::float8, a.transcript_state, c.kind, c.industry, coalesce(a.body ilike ${like} or a.transcript::text ilike ${like}, false) as hit, coalesce(c.data_through, a.last_seen_on)::text as through, count(*) over (partition by a.competitor_id, a.concept)::int as "conceptAds", (count(*) filter (where a.status = 'active') over (partition by a.competitor_id))::int as active_count
    from lens.competitor_ads a join lens.competitors c on c.id = a.competitor_id where a.brand_id = ${brandId} and (${competitorId ?? null}::uuid is null or a.competitor_id = ${competitorId ?? null}) and (${o.scope ?? null}::text is null or c.kind = ${o.scope ?? null})`;
  return rows.map(({ active_count, ...r }) => {
    const days = daysRun(r as never);
    return { ...r, days, awareness: awarenessOf({ text: r.excerpt, headline: r.headline, hook: r.hook, angle: r.angle, offer: r.offer }), style: styleOf(r as never), ...adSignal({ status: r.status, days, rank: r.rank, activeCount: active_count, conceptAds: r.conceptAds }, winnerDays) } as unknown as CompAd;
  });
}

export const SORTS = { signal: 'Strongest signal', newest: 'Newest launch', longest: 'Ran longest', rank: 'Most shown now' } as const;
export function filterAds(ads: CompAd[], f: Record<string, string | undefined>): CompAd[] {
  const q = f.q?.toLowerCase().trim(), min = Number(f.days) || 0;
  const out = ads.filter((a) => (!f.brand || a.competitor_id === f.brand) && (!f.format || a.format === f.format) && (!f.status || a.status === f.status) && (!f.tier || a.tier === f.tier) && (!f.angle || a.angle === f.angle) && (!f.hook || a.hook === f.hook)
    && (!f.offer || a.offer === f.offer) && (!f.product || a.product === f.product) && (!f.language || a.language === f.language) && a.days >= min && (!f.month || a.launched_on.startsWith(f.month)) && (!f.concept || a.concept === f.concept) && (!f.label || a.labels.includes(f.label))
    && (!f.length || lengthKey(a.duration_s) === f.length) && (!f.scope || a.kind === f.scope) && (!f.industry || a.industry === f.industry) && (!f.awareness || a.awareness === f.awareness) && (!f.style || a.style === f.style) && (!f.creator || (f.creator === 'any' ? !!a.creator : a.creator === f.creator)) && (!f.cta || a.cta === f.cta)
    && (!q || a.hit || `${a.headline} ${a.excerpt} ${a.product} ${a.competitor} ${a.creator} ${a.labels.join(' ')}`.toLowerCase().includes(q)));
  const by: Record<string, (a: CompAd, b: CompAd) => number> = { signal: (a, b) => b.score - a.score || b.days - a.days, newest: (a, b) => b.launched_on.localeCompare(a.launched_on) || b.score - a.score, longest: (a, b) => b.days - a.days, rank: (a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) };
  return out.sort(by[f.sort ?? 'signal'] ?? by.signal);
}

export interface Concept { key: string; sample: CompAd; ads: number; active: number; first: string; last: string; longest: number; formats: string[] }
export function concepts(ads: CompAd[]): Concept[] {
  const m = new Map<string, CompAd[]>();
  for (const a of ads) { const k = `${a.competitor_id}|${a.concept}`; m.set(k, [...(m.get(k) ?? []), a]); }
  return [...m.values()].map((v) => {
    const best = [...v].sort((a, b) => b.score - a.score)[0]!;
    return { key: best.concept, sample: best, ads: v.length, active: v.filter((a) => a.status === 'active').length, first: v.map((a) => a.launched_on).sort()[0]!, last: v.map((a) => a.launched_on).sort().at(-1)!, longest: Math.max(...v.map((a) => a.days)), formats: [...new Set(v.map((a) => a.format))] };
  }).sort((a, b) => b.ads * b.longest - a.ads * a.longest);
}

/** What changed in the latest `n` days the source covers, counted per brand. */
export function movement(ads: CompAd[], n = 7) {
  const since = (a: CompAd) => addDaysIso(a.through, -n + 1);
  return { launched: ads.filter((a) => a.launched_on >= since(a)), stopped: ads.filter((a) => a.paused_on && a.paused_on >= since(a)), running: ads.filter((a) => a.status === 'active') };
}
export function breakdown(ads: CompAd[], key: 'format' | 'angle' | 'hook' | 'offer' | 'language' | 'product' | 'cta' | 'style' | 'awareness', winnerDays: number) {
  const m = new Map<string, CompAd[]>();
  for (const a of ads) { const k = a[key] ?? 'not known'; m.set(k, [...(m.get(k) ?? []), a]); }
  return [...m.entries()].map(([value, v]) => ({ value, ads: v.length, share: v.length / ads.length, active: v.filter((a) => a.status === 'active').length, medianDays: median(v.map((a) => a.days))!, lasted: v.filter((a) => a.days >= winnerDays).length })).sort((a, b) => b.ads - a.ads);
}

// --- Own ads --------------------------------------------------------------------------------------------------------
export interface OwnAd { id: string; name: string; campaign: string; ad_set: string | null; objective: string | null; format: string; hook: string; angle: string; offer: string; language: string; headline: string | null; body: string | null; landing_url: string | null; thumb_url: string | null; creative: string | null; delivery: string | null; duration_s: number | null; persona: string; visual: string; theme: string; launched: string; totals: Totals }
export async function ownAds(tx: Tx, brandId: string, from: string, to: string): Promise<OwnAd[]> {
  const rows = await tx`select a.id, a.name, c.name as campaign, s.name as ad_set, c.objective, coalesce(o.format, 'other') as format, coalesce(o.hook, 'not known') as hook, coalesce(o.angle, 'not known') as angle, coalesce(o.offer, 'not known') as offer, coalesce(o.language, 'not known') as language,
      o.headline, o.body, coalesce(o.landing_url, a.landing_url) as landing_url, o.thumb_url, o.creative_external_id as creative, o.delivery, o.duration_s::float8, coalesce(o.persona, 'not tagged') as persona, coalesce(o.visual, 'not tagged') as visual, coalesce(o.theme, 'not tagged') as theme,
      coalesce(o.launched_on, (select min(day) from growth.insights_daily x where x.entity_id = a.id and x.level = 'ad'))::text as launched,
      sum(i.spend_brand_minor)::float8 as spend, sum(i.impressions)::float8 as impressions, sum(i.link_clicks)::float8 as clicks, coalesce(sum(i.landing_page_views), 0)::float8 as lpv, coalesce(sum(i.add_to_cart), 0)::float8 as atc, coalesce(sum(i.initiate_checkout), 0)::float8 as ic,
      sum(i.purchases)::float8 as purchases, sum(i.purchase_value_brand_minor)::float8 as value, coalesce(sum(i.video_plays), 0)::float8 as plays, sum(i.video_3s)::float8 as v3, sum(i.thruplays)::float8 as thru, coalesce(sum(i.video_p25), 0)::float8 as p25, coalesce(sum(i.video_p50), 0)::float8 as p50, coalesce(sum(i.video_p75), 0)::float8 as p75, coalesce(sum(i.clicks), 0)::float8 as "all", coalesce(sum(i.video_p100), 0)::float8 as p100
    from growth.insights_daily i join growth.ads a on a.id = i.entity_id join growth.campaigns c on c.id = a.campaign_id left join growth.ad_sets s on s.id = a.ad_set_id left join lens.own_ads o on o.ad_id = a.id
   where i.brand_id = ${brandId} and i.level = 'ad' and i.day between ${from} and ${to} group by a.id, c.id, s.id, o.ad_id`;
  return rows.map(({ spend, impressions, clicks, lpv, atc, ic, purchases, value, plays, v3, thru, p25, p50, p75, p100, all, ...r }) => ({ ...r, totals: { spend, impressions, clicks, lpv, atc, ic, purchases, value, plays, v3, thru, p25, p50, p75, p100, all } }) as unknown as OwnAd);
}

export const GROUPS = { creative: 'Creative', ad: 'Ad', name: 'Ad name', campaign: 'Campaign', ad_set: 'Ad set', format: 'Format', hook: 'Hook type', angle: 'Angle', offer: 'Offer', language: 'Language', headline: 'Headline', copy: 'Ad text', length: 'Video length', persona: 'Persona', visual: 'Visual style', theme: 'Message theme', landing: 'Landing page', part1: 'Name part 1', part2: 'Name part 2', part3: 'Name part 3', part4: 'Name part 4' } as const;
export type GroupBy = keyof typeof GROUPS;
function groupKey(a: OwnAd, g: GroupBy): string {
  switch (g) {
    case 'creative': return a.creative ?? a.id; case 'ad': return a.id; case 'name': return a.name; case 'campaign': return a.campaign; case 'ad_set': return a.ad_set ?? 'not known';
    case 'copy': return a.body?.trim() || 'no text'; case 'length': return lengthKey(a.duration_s) ?? 'not known';
    case 'headline': return a.headline ?? 'no headline'; case 'landing': return a.landing_url?.replace(/[?#].*$/, '') ?? 'not known';
    case 'part1': case 'part2': case 'part3': case 'part4': return namePart(a.name, Number(g.slice(4))) ?? 'not in the name';
    default: return a[g];
  }
}
export interface OwnGroup { key: string; label: string; ads: OwnAd[]; lead: OwnAd; totals: Totals; r: Ratios; prev: Totals | null; scores: { hook: number | null; hold: number | null; click: number | null; convert: number | null } }
export function groupOwn(ads: OwnAd[], g: GroupBy, minImpressions: number, prev: OwnAd[] = []): OwnGroup[] {
  const collect = (list: OwnAd[]) => { const m = new Map<string, OwnAd[]>(); for (const a of list) { const k = groupKey(a, g); m.set(k, [...(m.get(k) ?? []), a]); } return m; };
  const before = collect(prev), sum = (v: OwnAd[]) => v.reduce((t, a) => addTotals(t, a.totals), emptyTotals());
  const out = [...collect(ads).entries()].map(([key, v]) => {
    const lead = [...v].sort((a, b) => b.totals.spend - a.totals.spend)[0]!, totals = sum(v), p = before.get(key);
    return { key, label: g === 'creative' || g === 'ad' ? lead.name : key, ads: v, lead, totals, r: ratios(totals), prev: p ? sum(p) : null, scores: { hook: null, hold: null, click: null, convert: null } } as OwnGroup;
  });
  const fit = out.filter((x) => x.totals.impressions >= minImpressions), col = (k: 'hook' | 'hold' | 'ctr' | 'cvr') => fit.map((x) => x.r[k]);
  const H = col('hook'), W = col('hold'), C = col('ctr'), V = col('cvr');
  for (const x of fit) x.scores = { hook: percentile(x.r.hook, H), hold: percentile(x.r.hold, W), click: percentile(x.r.ctr, C), convert: V.some((v) => v) ? percentile(x.r.cvr, V) : null };
  return out.sort((a, b) => b.totals.spend - a.totals.spend);
}
/** Totals per ad and per day or week, for lines. The page adds them up by group before it works out a rate. */
export async function ownSeries(tx: Tx, brandId: string, from: string, to: string, unit: 'day' | 'week') {
  const rows = await tx`select entity_id as id, date_trunc(${unit}, day)::date::text as at, sum(spend_brand_minor)::float8 as spend, sum(impressions)::float8 as impressions, sum(link_clicks)::float8 as clicks, coalesce(sum(landing_page_views), 0)::float8 as lpv, coalesce(sum(add_to_cart), 0)::float8 as atc, coalesce(sum(initiate_checkout), 0)::float8 as ic,
      sum(purchases)::float8 as purchases, sum(purchase_value_brand_minor)::float8 as value, coalesce(sum(video_plays), 0)::float8 as plays, sum(video_3s)::float8 as v3, sum(thruplays)::float8 as thru, coalesce(sum(video_p25), 0)::float8 as p25, coalesce(sum(video_p50), 0)::float8 as p50, coalesce(sum(video_p75), 0)::float8 as p75, coalesce(sum(video_p100), 0)::float8 as p100, coalesce(sum(clicks), 0)::float8 as "all"
    from growth.insights_daily where brand_id = ${brandId} and level = 'ad' and day between ${from} and ${to} group by 1, 2 order by 2`;
  return rows.map(({ id, at, ...t }) => ({ id: id as string, at: at as string, totals: t as unknown as Totals }));
}
export function seriesOf(rows: Awaited<ReturnType<typeof ownSeries>>, ids: Set<string> | null) {
  const m = new Map<string, Totals>();
  for (const r of rows) if (!ids || ids.has(r.id)) m.set(r.at, addTotals(m.get(r.at) ?? emptyTotals(), r.totals));
  return m;
}
export interface Launch extends OwnGroup { launched: string; state: LaunchState }
export function launches(groups: OwnGroup[], t: { minSpend: number; targetCpa: number | null; targetRoas: number | null }): Launch[] {
  return groups.map((g) => ({ ...g, launched: g.ads.map((a) => a.launched).sort()[0]!, state: launchState(g.totals, t) })).sort((a, b) => b.launched.localeCompare(a.launched));
}
export const ownDays = (tx: Tx, brandId: string, ids: string[], from: string, to: string) => tx<{ day: string; spend: number; impressions: number; clicks: number; v3: number | null; purchases: number }[]>`select day::text, sum(spend_brand_minor)::float8 as spend, sum(impressions)::float8 as impressions, sum(link_clicks)::float8 as clicks, sum(video_3s)::float8 as v3, sum(purchases)::float8 as purchases
  from growth.insights_daily where brand_id = ${brandId} and level = 'ad' and entity_id = any(${ids}) and day between ${from} and ${to} group by day order by day`;

/** Which messages competitors use and we do not, over ads launched in the last 90 days or still running. */
export function angleMap(theirs: CompAd[], ours: OwnAd[], today: string) {
  const since = addDaysIso(today, -89), recent = theirs.filter((a) => a.status === 'active' || a.launched_on >= since);
  const brands = [...new Map(recent.map((a) => [a.competitor_id, a.competitor])).entries()].map(([id, name]) => ({ id, name, total: recent.filter((a) => a.competitor_id === id).length }));
  const rows = [...new Set([...recent.map((a) => a.angle), ...ours.map((a) => a.angle)])].filter((a) => a !== 'not known').map((angle) => ({ angle, ours: ours.filter((a) => a.angle === angle).length,
    cells: brands.map((b) => { const v = recent.filter((a) => a.competitor_id === b.id && a.angle === angle); return { id: b.id, ads: v.length, share: b.total ? v.length / b.total : 0, medianDays: median(v.map((a) => a.days)) }; }) }));
  return { brands, rows: rows.sort((a, b) => b.cells.reduce((s, c) => s + c.share, 0) - a.cells.reduce((s, c) => s + c.share, 0)) };
}

/** Creators: public directory rows, plus every page that ran an ad together with a collected brand. */
import type { Tx } from '@/core/db';
import { OUTREACH } from './operations';
import type { CompAd } from './queries';

export interface Creator { key: string; handle: string | null; name: string; city: string | null; niches: string[]; followers: number | null; engagement: number | null; reel_plays: number | null; source: string; source_url: string | null; checked_on: string | null; mine: boolean;
  ads: CompAd[]; running: number; brands: string[]; status: keyof typeof OUTREACH | null; quoted: number | null; deliverables: string | null; note: string | null }
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export const size = (n: number | null) => (n === null ? null : n < 10_000 ? 'nano' : n < 100_000 ? 'micro' : n < 500_000 ? 'mid' : 'large');
export const SIZES = { nano: 'Under 10K', micro: '10K to 100K', mid: '100K to 500K', large: 'Over 500K' } as const;
export const compact = (n: number | null) => (n === null ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}K` : String(n));
/** A rate this high is rare and often means one viral post or bought reactions. It is a reason to check, not a verdict. */
export const unusual = (e: number | null) => e !== null && e > 15;

export async function creators(tx: Tx, brandId: string, ads: CompAd[]): Promise<Creator[]> {
  const rows = await tx`select distinct on (handle) handle, name, city, niches, followers, engagement::float8, reel_plays, source, source_url, checked_on::text, brand_id is not null as mine from lens.creators where brand_id is null or brand_id = ${brandId} order by handle, brand_id nulls last`;
  const out = await tx`select creator_key, name, status, quoted_minor::float8 as quoted, deliverables, note from lens.outreach where brand_id = ${brandId}`, st = new Map(out.map((o) => [o.creator_key as string, o]));
  const partner = new Map<string, CompAd[]>();
  for (const a of ads) if (a.creator) partner.set(a.creator, [...(partner.get(a.creator) ?? []), a]);
  const used = new Set<string>(), list: Creator[] = [];
  const finish = (c: Omit<Creator, 'ads' | 'running' | 'brands' | 'status' | 'quoted' | 'deliverables' | 'note'>, mine: CompAd[]) => { const o = st.get(c.key); list.push({ ...c, ads: mine, running: mine.filter((a) => a.status === 'active').length, brands: [...new Set(mine.map((a) => a.competitor))], status: o?.status ?? null, quoted: o?.quoted ?? null, deliverables: o?.deliverables ?? null, note: o?.note ?? null }); };
  for (const r of rows) {
    const hit = [...partner.keys()].find((k) => norm(k) === norm(r.handle) || (r.name && norm(r.name).length > 7 && norm(k) === norm(r.name)));
    if (hit) used.add(hit);
    finish({ key: r.handle, handle: r.handle, name: r.name ?? `@${r.handle}`, city: r.city, niches: r.niches, followers: r.followers, engagement: r.engagement, reel_plays: r.reel_plays, source: r.source, source_url: r.source_url, checked_on: r.checked_on, mine: r.mine }, hit ? partner.get(hit)! : []);
  }
  for (const [name, v] of partner) if (!used.has(name)) { const handle = /^[a-z0-9._]{3,40}$/.test(name) && /[._]/.test(name) ? name : null; finish({ key: `ad:${name}`.slice(0, 80), handle, name, city: null, niches: [...new Set(v.map((a) => a.industry?.toLowerCase()).filter((x): x is string => !!x))], followers: null, engagement: null, reel_plays: null, source: 'Meta Ad Library', source_url: null, checked_on: v.map((a) => a.through).sort().at(-1)!, mine: false }, v); }
  return list;
}

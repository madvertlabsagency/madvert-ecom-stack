/** What is rising across the collected brands. Facts only: launches, how long ads run, and which looks and words repeat. */
import { addDaysIso } from '@/modules/growth/metrics';
import type { CompAd } from './queries';
import { median, STYLES } from './rules';

const STOP = new Set('the and for with your you our are this that from have has was not but all can now get new more just one out its it in on of to is a an be at by or as we us if so no do up my me i his her their they them than when what who why how will into over off only most every made make made feel like day days help helps https www com also been about after before while still even less any each both these those here there where which would should could much very well then too via per dont don re ve ll nhi nahi hai hain ka ki ke ko se mein ho aur ap aap apni apna jo ye yeh wo woh bhi kar karein karo'.split(' '));
export interface Mover { key: string; label: string; now: number; before: number; share: number; change: number | null; example: CompAd }
/** Share of new launches now against the same number of days before. Uses each brand's own last collected day. */
export function movers(ads: CompAd[], key: (a: CompAd) => string[], label: (k: string) => string, days = 60): { rows: Mover[]; now: number; before: number } {
  const now = ads.filter((a) => a.launched_on > addDaysIso(a.through, -days)), before = ads.filter((a) => a.launched_on <= addDaysIso(a.through, -days) && a.launched_on > addDaysIso(a.through, -2 * days));
  const count = (l: CompAd[]) => { const m = new Map<string, CompAd[]>(); for (const a of l) for (const k of new Set(key(a))) m.set(k, [...(m.get(k) ?? []), a]); return m; };
  const A = count(now), B = count(before);
  return { now: now.length, before: before.length, rows: [...A.entries()].map(([k, v]) => { const share = v.length / now.length, was = before.length ? (B.get(k)?.length ?? 0) / before.length : null; return { key: k, label: label(k), now: v.length, before: B.get(k)?.length ?? 0, share, change: was === null ? null : share - was, example: [...v].sort((a, b) => b.score - a.score)[0]! }; }).sort((a, b) => b.now - a.now) };
}
export const words = (a: CompAd) => `${a.headline ?? ''} ${a.excerpt ?? ''}`.toLowerCase().replace(/[^\p{L}\s]+/gu, ' ').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w) && !a.competitor.toLowerCase().includes(w));
export const styleName = (k: string) => STYLES[k as keyof typeof STYLES] ?? k;
export function watch(ads: CompAd[], days = 30) {
  return [...new Set(ads.map((a) => a.competitor_id))].map((id) => {
    const v = ads.filter((a) => a.competitor_id === id), since = addDaysIso(v[0]!.through, -days + 1), launched = v.filter((a) => a.launched_on >= since);
    return { id, name: v[0]!.competitor, kind: v[0]!.kind, industry: v[0]!.industry, through: v[0]!.through, launched: launched.length, running: v.filter((a) => a.status === 'active').length, lasted: v.filter((a) => a.tier === 'winner').length, life: median(v.map((a) => a.days))!, best: [...v].sort((a, b) => b.score - a.score).slice(0, 3) };
  }).sort((a, b) => b.launched - a.launched || b.running - a.running);
}
/** Best ads, each message once and at most `per` from one brand, so one busy brand does not fill the page. */
export function topAds(ads: CompAd[], n: number, per = 3) {
  const seen = new Set<string>(), by = new Map<string, number>();
  return [...ads].sort((a, b) => b.score - a.score || b.launched_on.localeCompare(a.launched_on)).filter((a) => { const k = a.competitor_id + a.concept, c = by.get(a.competitor_id) ?? 0; if (seen.has(k) || c >= per) return false; seen.add(k); by.set(a.competitor_id, c + 1); return true; }).slice(0, n);
}

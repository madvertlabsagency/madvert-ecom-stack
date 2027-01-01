import type { Tx } from '@/core/db';
import { addDaysIso } from '@/modules/growth/metrics';
import { groupOwn, GROUPS, ownAds, type GroupBy, type OwnAd } from './queries';
import { lengthKey } from './rules';
import { metric, METRICS, type MetricKey, type Sp } from './metrics';

const KEYS = ['format', 'hook', 'angle', 'offer', 'campaign', 'landing', 'length', 'persona', 'visual', 'theme', 'delivery'] as const;
const page = (a: OwnAd) => a.landing_url?.replace(/[?#].*$/, '') ?? 'not known';
const val = (a: OwnAd, k: (typeof KEYS)[number]) => (k === 'landing' ? page(a) : k === 'length' ? lengthKey(a.duration_s) ?? 'not known' : k === 'delivery' ? (a.delivery ?? 'not known').toUpperCase() : a[k]);
/** One filtered, grouped and sorted report over our own ads; the page and the CSV use the same function. */
export async function ownReport(tx: Tx, brandId: string, sp: Sp, period: { from: string; to: string }, minImpressions: number, defaults: { g?: GroupBy; s?: MetricKey } = {}) {
  const all = await ownAds(tx, brandId, period.from, period.to);
  const len = Math.round((Date.parse(period.to) - Date.parse(period.from)) / 86_400_000) + 1;
  const before = await ownAds(tx, brandId, addDaysIso(period.from, -len), addDaysIso(period.from, -1));
  const q = sp.q?.toLowerCase(), keep = (a: OwnAd) => KEYS.every((k) => !sp[k] || val(a, k) === sp[k]) && (!q || `${a.name} ${a.campaign} ${a.headline} ${a.body}`.toLowerCase().includes(q));
  const g = (sp.g && sp.g in GROUPS ? sp.g : defaults.g ?? 'creative') as GroupBy, sort = (sp.s && sp.s in METRICS ? sp.s : defaults.s ?? 'spend') as MetricKey;
  const groups = groupOwn(all.filter(keep), g, minImpressions, before.filter(keep));
  const m = metric(sort), dir = m.good === 'down' ? 1 : -1;
  groups.sort((a, b) => { const x = m.get(a.totals, a.r), y = m.get(b.totals, b.r); return x === null ? (y === null ? 0 : 1) : y === null ? -1 : (x - y) * dir; });
  const options = Object.fromEntries(KEYS.map((k) => [k, [...new Set(all.map((a) => val(a, k)))].sort()])) as Record<(typeof KEYS)[number], string[]>;
  return { groups, g, sort, options, total: all.length };
}

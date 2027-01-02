/** Ready-made reports over our own ads. Each is the same engine with another question, so every filter and view works on all of them. */
import type { GroupBy, OwnGroup } from './queries';
import { metric, type MetricKey, type Sp } from './metrics';

export type View = 'cards' | 'chart' | 'line' | 'table';
export interface Preset { title: string; ask: string; kind: 'Top performers' | 'Comparisons' | 'Launches and trends'; icon: string; g: GroupBy; s: MetricKey; m: MetricKey[]; v: View; fixed?: Sp; href?: string; tagged?: boolean; note?: string; keep?: (g: OwnGroup) => boolean; order?: (a: OwnGroup, b: OwnGroup) => number }
const needs = (k: MetricKey) => (g: OwnGroup) => metric(k).get(g.totals, g.r) !== null;
export const PRESETS: Record<string, Preset> = {
  'top-creatives': { title: 'Top creatives', ask: 'Which creatives get the spend, and what do they return?', kind: 'Top performers', icon: 'trophy', g: 'creative', s: 'spend', m: ['spend', 'roas', 'cpa', 'hook', 'hold', 'ctr'], v: 'cards' },
  'active-ads': { title: 'All active ads', ask: 'What is running right now?', kind: 'Top performers', icon: 'radio', g: 'ad', s: 'spend', m: ['spend', 'roas', 'cpa', 'hook', 'ctr'], v: 'table', fixed: { delivery: 'ACTIVE' }, note: 'Running means the status Meta gave at the last refresh.' },
  'top-hooks': { title: 'Top hooks', ask: 'Which openings stop the scroll?', kind: 'Top performers', icon: 'magnet', g: 'creative', s: 'hook', m: ['hook', 'hold', 'ctr', 'cpa', 'spend'], v: 'cards', keep: needs('hook'), note: 'A strong hook is not a winner yet. Read cost per purchase next to it.' },
  'top-hold': { title: 'Top hold', ask: 'Which videos keep people watching after the hook?', kind: 'Top performers', icon: 'timer', g: 'creative', s: 'hold', m: ['hold', 'hook', 'done', 'ctr', 'cpa', 'spend'], v: 'cards', keep: needs('hold') },
  'top-clicks': { title: 'Top clicks', ask: 'Which ads send people to the store?', kind: 'Top performers', icon: 'pointer', g: 'creative', s: 'ctr', m: ['ctr', 'cpc', 'clicks', 'lpv', 'cvr', 'spend'], v: 'cards', note: 'Clicks alone do not prove a winner. Check click to purchase as well.' },
  'top-copy': { title: 'Top copy', ask: 'Which ad text makes people tap See more and click?', kind: 'Top performers', icon: 'text', g: 'copy', s: 'more', m: ['more', 'ctr', 'cvr', 'cpa', 'spend'], v: 'table' },
  'top-engagers': { title: 'Top engagers', ask: 'Which ads make people react, open or click anything?', kind: 'Top performers', icon: 'heart', g: 'creative', s: 'engage', m: ['engage', 'more', 'ctr', 'hook', 'spend'], v: 'cards', keep: needs('engage') },
  'top-converters': { title: 'Top converters', ask: 'Which ads turn clicks into orders?', kind: 'Top performers', icon: 'cart', g: 'creative', s: 'cvr', m: ['cvr', 'cpa', 'roas', 'purchases', 'aov', 'spend'], v: 'cards', keep: (g) => g.totals.purchases > 0 },
  scalers: { title: 'Scalers', ask: 'Which creatives took more budget than in the days before?', kind: 'Top performers', icon: 'trend', g: 'creative', s: 'spend', m: ['spend', 'roas', 'cpa', 'purchases', 'hook'], v: 'table', keep: (g) => g.totals.spend > (g.prev?.spend ?? 0), order: (a, b) => b.totals.spend - (b.prev?.spend ?? 0) - (a.totals.spend - (a.prev?.spend ?? 0)), note: 'Sorted by the extra spend against the same number of days before.' },
  video: { title: 'Video analysis', ask: 'Where do viewers stay, and where do they leave?', kind: 'Top performers', icon: 'video', g: 'creative', s: 'spend', m: ['hook', 'hold', 'done', 'ctr', 'cpa', 'spend'], v: 'table', fixed: { format: 'video' } },
  static: { title: 'Static analysis', ask: 'Which pictures earn the click and the order?', kind: 'Top performers', icon: 'image', g: 'creative', s: 'spend', m: ['ctr', 'cvr', 'cpa', 'roas', 'spend'], v: 'cards', fixed: { format: 'image' } },
  'ad-type': { title: 'Ad type comparison', ask: 'Video, image or carousel: what works for us?', kind: 'Comparisons', icon: 'shapes', g: 'format', s: 'spend', m: ['spend', 'roas', 'cpa', 'ctr', 'cvr', 'hook'], v: 'chart' },
  landing: { title: 'Landing page analysis', ask: 'Which page turns visits into orders?', kind: 'Comparisons', icon: 'page', g: 'landing', s: 'spend', m: ['spend', 'clicks', 'lpv', 'cvr', 'aov', 'roas', 'cpa'], v: 'table' },
  length: { title: 'Ad length comparison', ask: 'How long should our videos be?', kind: 'Comparisons', icon: 'ruler', g: 'length', s: 'spend', m: ['hook', 'hold', 'done', 'ctr', 'cpa', 'spend'], v: 'chart', fixed: { format: 'video' } },
  'hook-types': { title: 'Hook type analysis', ask: 'Question, problem, offer: which opening works?', kind: 'Comparisons', icon: 'magnet', g: 'hook', s: 'hook', m: ['hook', 'hold', 'ctr', 'cpa', 'roas', 'spend'], v: 'chart' },
  messaging: { title: 'Messaging angle analysis', ask: 'Which message sells?', kind: 'Comparisons', icon: 'message', g: 'angle', s: 'spend', m: ['spend', 'roas', 'cpa', 'cvr', 'hook', 'ctr'], v: 'chart' },
  offers: { title: 'Offer comparison', ask: 'Which offer brings cheaper orders?', kind: 'Comparisons', icon: 'tag', g: 'offer', s: 'spend', m: ['spend', 'cpa', 'aov', 'roas', 'cvr'], v: 'chart' },
  headlines: { title: 'Headline comparison', ask: 'Which headline earns the click?', kind: 'Comparisons', icon: 'text', g: 'headline', s: 'ctr', m: ['ctr', 'cvr', 'cpa', 'spend'], v: 'table' },
  persona: { title: 'Persona analysis', ask: 'Which customer type answers?', kind: 'Comparisons', icon: 'user', g: 'persona', s: 'spend', m: ['spend', 'roas', 'cpa', 'hook', 'ctr'], v: 'chart', tagged: true },
  visual: { title: 'Visual style analysis', ask: 'Which look works best?', kind: 'Comparisons', icon: 'palette', g: 'visual', s: 'spend', m: ['spend', 'hook', 'ctr', 'cpa', 'roas'], v: 'chart', tagged: true },
  theme: { title: 'Message theme analysis', ask: 'Which theme deserves more ads?', kind: 'Comparisons', icon: 'layers', g: 'theme', s: 'spend', m: ['spend', 'roas', 'cpa', 'hook', 'ctr'], v: 'chart', tagged: true },
  launches: { title: 'New launches', ask: 'What did we launch, and did it work?', kind: 'Launches and trends', icon: 'rocket', g: 'creative', s: 'spend', m: [], v: 'cards', href: '/lens/launches' },
  weekly: { title: 'Week over week trends', ask: 'Are we getting better or worse?', kind: 'Launches and trends', icon: 'trend', g: 'creative', s: 'spend', m: [], v: 'line', href: '/lens/reports/weekly' },
  leaderboard: { title: 'Leaderboard', ask: 'Who moved up and who fell this week?', kind: 'Launches and trends', icon: 'medal', g: 'creative', s: 'spend', m: [], v: 'table', href: '/lens/leaderboard' },
  compare: { title: 'Name part comparison', ask: 'Compare any part of your ad names.', kind: 'Launches and trends', icon: 'split', g: 'part1', s: 'spend', m: [], v: 'table', href: '/lens/compare?g=part1' },
};
export const reportHref = (key: string) => PRESETS[key]?.href ?? `/lens/reports/${key}`;
/** Groups with an unreliable sample stay visible, but below those with enough impressions. */
export function arrange(groups: OwnGroup[], p: Preset, minImpressions: number, sorted: boolean) {
  const list = p.keep ? groups.filter(p.keep) : [...groups];
  if (sorted) return list;
  if (p.order) return list.sort(p.order);
  return p.s === 'spend' ? list : [...list.filter((g) => g.totals.impressions >= minImpressions), ...list.filter((g) => g.totals.impressions < minImpressions)];
}

import type { Ratios, Totals } from './rules';
/** The figures a report can show. `good` says which direction is better, so colours and changes read correctly. */
export interface Metric { label: string; kind: 'money' | 'pct' | 'num' | 'ratio'; good: 'up' | 'down' | 'none'; get: (t: Totals, r: Ratios) => number | null; help: string }
export const METRICS = {
  spend: { label: 'Spend', kind: 'money', good: 'none', get: (t) => t.spend, help: 'Amount Meta charged' },
  roas: { label: 'ROAS', kind: 'ratio', good: 'up', get: (_, r) => r.roas, help: 'Purchase value reported by Meta divided by spend' },
  cpa: { label: 'Cost per purchase', kind: 'money', good: 'down', get: (_, r) => r.cpa, help: 'Spend divided by purchases' },
  purchases: { label: 'Purchases', kind: 'num', good: 'up', get: (t) => t.purchases, help: 'Purchases Meta credits to the ad' },
  value: { label: 'Purchase value', kind: 'money', good: 'up', get: (t) => t.value, help: 'Value of those purchases' },
  hook: { label: 'Hook rate (thumbstop)', kind: 'pct', good: 'up', get: (_, r) => r.hook, help: '3-second views divided by impressions' },
  hold: { label: 'Hold rate', kind: 'pct', good: 'up', get: (_, r) => r.hold, help: 'ThruPlays divided by 3-second views' },
  ctr: { label: 'Link CTR', kind: 'pct', good: 'up', get: (_, r) => r.ctr, help: 'Link clicks divided by impressions' },
  cpc: { label: 'Cost per link click', kind: 'money', good: 'down', get: (_, r) => r.cpc, help: 'Spend divided by link clicks' },
  cpm: { label: 'CPM', kind: 'money', good: 'down', get: (_, r) => r.cpm, help: 'Cost of 1,000 impressions' },
  more: { label: 'See more rate', kind: 'pct', good: 'up', get: (_, r) => r.more, help: 'Clicks that stay on the ad, such as See more, divided by impressions' },
  engage: { label: 'All clicks rate', kind: 'pct', good: 'up', get: (t) => (t.all && t.impressions ? t.all / t.impressions : null), help: 'Every click on the ad (link, see more, profile, reactions) divided by impressions' },
  cvr: { label: 'Click to purchase', kind: 'pct', good: 'up', get: (_, r) => r.cvr, help: 'Purchases divided by link clicks' },
  lpv: { label: 'Page load rate', kind: 'pct', good: 'up', get: (_, r) => r.lpv, help: 'Landing page views divided by link clicks' },
  aov: { label: 'Order value', kind: 'money', good: 'up', get: (_, r) => r.aov, help: 'Purchase value divided by purchases' },
  done: { label: 'Watched to the end', kind: 'pct', good: 'up', get: (_, r) => r.done, help: 'Full views divided by video plays' },
  impressions: { label: 'Impressions', kind: 'num', good: 'none', get: (t) => t.impressions, help: 'Times the ad was shown' },
  clicks: { label: 'Link clicks', kind: 'num', good: 'up', get: (t) => t.clicks, help: 'Clicks to the website' },
  atc: { label: 'Adds to cart', kind: 'num', good: 'up', get: (t) => t.atc, help: 'Adds to cart reported by Meta' },
  ic: { label: 'Checkouts started', kind: 'num', good: 'up', get: (t) => t.ic, help: 'Checkouts started, reported by Meta' },
} satisfies Record<string, Metric>;
export type MetricKey = keyof typeof METRICS;
export const metric = (k: MetricKey): Metric => METRICS[k];
export const DEFAULT_METRICS: MetricKey[] = ['spend', 'roas', 'cpa', 'hook', 'hold', 'ctr'];
export const pickMetrics = (v: string | string[] | undefined): MetricKey[] => { const m = (Array.isArray(v) ? v : (v ?? '').split(',')).filter((k): k is MetricKey => k in METRICS); return m.length ? [...new Set(m)].slice(0, 10) : DEFAULT_METRICS; };

export type Sp = Record<string, string | undefined>;
/** Next gives repeated parameters as arrays; join them so every page works with plain strings. */
export const flat = (sp: Record<string, string | string[] | undefined>): Sp => Object.fromEntries(Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v]));
export function link(path: string, sp: Sp, patch: Sp = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v && k !== 'ok' && k !== 'err') q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

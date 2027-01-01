import type { CompAd } from '@/modules/lens/queries';
import { nice, TIER_LABEL } from '@/modules/lens/rules';
import type { FilterDef } from './ui';
const count = (ads: CompAd[], k: 'angle' | 'hook' | 'offer' | 'product' | 'language' | 'format') => { const m = new Map<string, number>(); for (const a of ads) if (a[k]) m.set(a[k]!, (m.get(a[k]!) ?? 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([value, n]) => ({ value, label: `${nice(value)} (${n})` })); };
export function compFilters(ads: CompAd[], withBrand = true): FilterDef[] {
  const brands = [...new Map(ads.map((a) => [a.competitor_id, a.competitor])).entries()].map(([value, label]) => ({ value, label }));
  const labels = [...new Set(ads.flatMap((a) => a.labels))].sort().map((value) => ({ value, label: value }));
  return [...(withBrand ? [{ key: 'brand', label: 'Brand', options: brands }] : []), { key: 'tier', label: 'Signal', options: Object.entries(TIER_LABEL).map(([value, label]) => ({ value, label })) },
    { key: 'status', label: 'Running', options: [{ value: 'active', label: 'Running when last seen' }, { value: 'inactive', label: 'Stopped' }] }, { key: 'days', label: 'Ran at least', options: [3, 7, 14, 30, 60, 90].map((d) => ({ value: String(d), label: `${d} days` })) },
    { key: 'format', label: 'Format', options: count(ads, 'format') }, { key: 'month', label: 'Launched in', options: [...new Set(ads.map((a) => a.launched_on.slice(0, 7)))].sort().reverse().map((value) => ({ value, label: new Date(`${value}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) })) },
    { key: 'product', label: 'Product', options: count(ads, 'product') }, { key: 'angle', label: 'Angle', options: count(ads, 'angle') }, { key: 'hook', label: 'Hook', options: count(ads, 'hook') }, { key: 'offer', label: 'Offer', options: count(ads, 'offer') }, { key: 'language', label: 'Language', options: count(ads, 'language') },
    ...(labels.length ? [{ key: 'label', label: 'Your label', options: labels }] : [])];
}

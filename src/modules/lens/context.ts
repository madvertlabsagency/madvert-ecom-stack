import 'server-only';
import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { lensSettings } from './queries';

/** Lens uses Growth's permissions and targets: the same people work on ads. */
export async function requireLens() {
  const staff = await requireGrowth();
  const lens = await read(staff, (tx) => lensSettings(tx, staff.brand.id));
  const s = staff.settings;
  return { ...staff, lens, cur: s.currency.trim(), hide: !staff.caps.finance,
    targets: { minSpend: Number(s.min_spend_minor), targetCpa: s.target_cpa_minor === null ? null : Number(s.target_cpa_minor), targetRoas: s.target_roas_bp === null ? null : s.target_roas_bp / 10000 } };
}
export { read };

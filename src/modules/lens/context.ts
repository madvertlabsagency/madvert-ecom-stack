import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getStaff } from '@/core/auth';
import { asSystem, asUser } from '@/core/db';
import type { GrowthSettings } from '@/modules/growth/context';
import { initializeGrowth } from '@/modules/growth/demo';
import { todayIn } from '@/modules/profit/periods';
import { CAPS, lensAction, type Cap } from './access';
import { lensSettings } from './queries';

export interface Project { id: string; name: string; organization_id: string; organization_name: string; currency: string; timezone: string; role: string }

/** Everybody who may open this app: core staff of a brand, and people added to single projects. */
export async function lensPeople() {
  const s = await getStaff();
  if (!s) redirect('/login?next=/lens');
  const shared = await asUser(s.userId, (tx) => tx<Project[]>`select id, name, organization_id, organization_name, currency, timezone, level as role from lens.my_projects()`);
  const own: Project[] = s.brands.map(({ id, name, organization_id, organization_name, currency, timezone, role }) => ({ id, name, organization_id, organization_name, currency, timezone, role }));
  const projects = [...own, ...shared.filter((p) => !own.some((b) => b.id === p.id))];
  const chosen = (await cookies()).get('mt_brand')?.value;
  return { userId: s.userId, email: s.email, projects, brand: projects.find((p) => p.id === chosen) ?? projects[0] ?? null, hasOtherApps: own.length > 0 || s.isPlatformAdmin };
}

export async function requireLens() {
  const p = await lensPeople();
  if (!p.brand) redirect(p.hasOtherApps ? '/setup' : '/login?e=noproject');
  const brand = p.brand;
  const r = await asUser(p.userId, async (tx) => {
    const c = await tx.unsafe(`select ${CAPS.map((k) => `lens.can($1::uuid, '${k}') as "${k}"`).join(', ')}`, [brand.id]);
    return c[0] as unknown as Record<Cap, boolean>;
  });
  if (!r.read) redirect('/login?e=noproject');
  // A project needs its targets row once. Creating it is harmless to repeat.
  const load = () => lensAction(p.userId, brand.id, 'read', async (tx) => ({ settings: (await tx`select * from growth.settings where brand_id = ${brand.id}`)[0] as unknown as GrowthSettings | undefined, lens: await lensSettings(tx, brand.id) }));
  let d = await load();
  if (!d.settings) { await asSystem((tx) => initializeGrowth(tx, brand.id, { currency: brand.currency })); d = await load(); }
  const s = d.settings!;
  return { userId: p.userId, email: p.email, projects: p.projects, otherApps: p.hasOtherApps, brand, caps: r, settings: s, lens: d.lens, today: todayIn(brand.timezone), cur: s.currency.trim(), hide: !r.finance,
    targets: { minSpend: Number(s.min_spend_minor), targetCpa: s.target_cpa_minor === null ? null : Number(s.target_cpa_minor), targetRoas: s.target_roas_bp === null ? null : s.target_roas_bp / 10000 } };
}
export type LensStaff = Awaited<ReturnType<typeof requireLens>>;
/** Reads for a page, with the 'read' capability checked in the database first. */
export const read = <T,>(st: LensStaff, fn: Parameters<typeof lensAction<T>>[3]) => lensAction(st.userId, st.brand.id, 'read', fn);

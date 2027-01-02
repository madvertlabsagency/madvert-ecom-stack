import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { asSystem, asUser } from './db';
import { supabaseServer } from './supabase';
import { bootstrapAdmins } from './env';

export type Role = 'owner' | 'admin' | 'operations' | 'finance' | 'support' | 'viewer';
export interface BrandAccess { id: string; name: string; slug: string; organization_id: string; organization_name: string; role: Role; currency: string; timezone: string }
export interface Staff { userId: string; email: string; isPlatformAdmin: boolean; brands: BrandAccess[]; brand: BrandAccess | null }

/** Verified user from Supabase Auth (getUser validates the JWT with the Auth server; never trust the cookie alone). */
export const currentUser = cache(async () => {
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: (data.user.email ?? '').toLowerCase() };
});

/**
 * Memoised per request *and* per chosen brand: a server action that sets mt_brand and then redirects renders the
 * target page in the same request, which must see the new brand (and its new membership), not the cached old one.
 */
export const getStaff = async (): Promise<Staff | null> => loadStaff((await cookies()).get('mt_brand')?.value);
const loadStaff = cache(async (chosen: string | undefined): Promise<Staff | null> => {
  const user = await currentUser();
  if (!user) return null;
  const isBootstrap = bootstrapAdmins().includes(user.email);
  const profile = await asSystem(async (tx) => {
    const [p] = await tx`insert into core.profiles (id, email, is_platform_admin) values (${user.id}, ${user.email}, ${isBootstrap})
                          on conflict (id) do update set email = excluded.email,
                            is_platform_admin = core.profiles.is_platform_admin or excluded.is_platform_admin
                          returning is_platform_admin`;
    return p!;
  });
  const brands = await asUser(user.id, (tx) => tx<BrandAccess[]>`
    select b.id, b.name, b.slug, b.organization_id, o.name as organization_name, core.brand_role(b.id) as role, b.currency, b.timezone
      from core.brands b join core.organizations o on o.id = b.organization_id order by o.name, b.name`);
  const brand = brands.find((b) => b.id === chosen) ?? brands[0] ?? null;
  return { userId: user.id, email: user.email, isPlatformAdmin: Boolean(profile.is_platform_admin), brands: [...brands], brand };
});

const onlyAnalytics = cache(async (userId: string) => (await asSystem((tx) => tx`select 1 from lens.members where user_id = ${userId} limit 1`)).length > 0);
export async function requireStaff(): Promise<Staff> {
  const s = await getStaff();
  if (!s) redirect('/login');
  // People added to single projects of Madvert Analytics have no role in any other app.
  if (!s.brands.length && !s.isPlatformAdmin && (await onlyAnalytics(s.userId))) redirect('/lens');
  return s;
}

export async function requireBrand(): Promise<Staff & { brand: BrandAccess }> {
  const s = await requireStaff();
  if (!s.brand) redirect('/setup');
  return s as Staff & { brand: BrandAccess };
}

const LEVEL: Record<string, Role[]> = {
  manage: ['owner', 'admin'],
  operate: ['owner', 'admin', 'operations'],
  finance: ['owner', 'admin', 'finance'],
  support: ['owner', 'admin', 'operations', 'support'],
};
export const can = (role: Role | undefined, need: keyof typeof LEVEL) => Boolean(role && LEVEL[need]!.includes(role));

export function assertCan(role: Role | undefined, need: keyof typeof LEVEL) {
  if (!can(role, need)) throw new Error('You do not have permission for this action.');
}

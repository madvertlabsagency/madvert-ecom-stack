import 'server-only';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import { requireStaff, type BrandAccess, type Staff } from '@/core/auth';
import { asUser } from '@/core/db';
import { todayIn } from '@/modules/profit/periods';
import type { Cap } from './access';

export interface SupplySettings { is_demo: boolean; currency: string; default_safety_days: number; default_target_cover_days: number; po_approval_threshold_minor: string; shopify_sync_mode: string; ai_enabled: boolean }
export type SupplyStaff = Staff & { brand: BrandAccess; settings: SupplySettings; today: string; caps: Record<Cap, boolean> };

const CAPS: Cap[] = ['read', 'operate', 'procure', 'produce', 'quality', 'approve', 'configure', 'finance'];

/** Signed-in staff with Supply access to the selected brand; sends to setup when Supply is not initialised. */
export async function requireSupply(opts: { allowUninitialized?: boolean } = {}): Promise<SupplyStaff> {
  const s = await requireStaff();
  if (!s.brand) redirect('/setup');
  const { settings, caps } = await asUser(s.userId, async (tx) => {
    const [st] = await tx`select is_demo, currency, default_safety_days, default_target_cover_days, po_approval_threshold_minor::text, shopify_sync_mode, ai_enabled from supply.settings where brand_id = ${s.brand!.id}`;
    const r = await tx.unsafe(`select ${CAPS.map((k) => `supply.can($1::uuid, '${k}') as "${k}"`).join(', ')}`, [s.brand!.id]);
    return { settings: st, caps: r[0] as unknown as Record<Cap, boolean> };
  });
  if (!caps.read) redirect('/supply/setup?denied=1');
  if (!settings && !opts.allowUninitialized) redirect('/supply/setup');
  return { ...s, brand: s.brand, settings: settings as unknown as SupplySettings, today: todayIn(s.brand.timezone), caps };
}

export function friendly(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => (i.path.length ? `${i.path.join(' ')}: ` : '') + i.message).join('; ').slice(0, 300);
  const msg = (e as Error)?.message ?? 'Something went wrong';
  if (/duplicate key/.test(msg)) return 'That record already exists.';
  return msg.slice(0, 400);
}

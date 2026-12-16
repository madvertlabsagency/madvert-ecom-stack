import 'server-only';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import type postgres from 'postgres';
import { requireStaff, type BrandAccess, type Staff } from '@/core/auth';
import { asUser } from '@/core/db';
import { todayIn } from '@/modules/profit/periods';
import { CAPS, engageAction, type Cap } from './access';
import { resolveRules, type Rules } from './rules';

export interface EngageSettings { is_demo: boolean; currency: string; rules: Rules; messaging_enabled: boolean; automation_emergency_stop: boolean; ai_enabled: boolean; last_sync_at: Date | null }
export type EngageStaff = Staff & { brand: BrandAccess; settings: EngageSettings; today: string; caps: Record<Cap, boolean> };

/** Signed-in staff with Engage access to the selected brand; sends to setup when Engage is not initialised. */
export async function requireEngage(opts: { allowUninitialized?: boolean } = {}): Promise<EngageStaff> {
  const s = await requireStaff();
  if (!s.brand) redirect('/setup');
  const { settings, caps } = await asUser(s.userId, async (tx) => {
    const [st] = await tx`select is_demo, currency, rules, messaging_enabled, automation_emergency_stop, ai_enabled, last_sync_at from engage.settings where brand_id = ${s.brand!.id}`;
    const r = await tx.unsafe(`select ${CAPS.map((k) => `engage.can($1::uuid, '${k}') as "${k}"`).join(', ')}`, [s.brand!.id]);
    return { settings: st, caps: r[0] as unknown as Record<Cap, boolean> };
  });
  if (!caps.read) redirect('/customers/setup?denied=1');
  if (!settings && !opts.allowUninitialized) redirect('/customers/setup');
  const st = settings ? { ...(settings as unknown as EngageSettings), rules: resolveRules(settings.rules) } : (null as unknown as EngageSettings);
  return { ...s, brand: s.brand, settings: st, today: todayIn(s.brand.timezone), caps };
}

/** Reads for a page, with the 'read' capability checked in the database first. */
export const read = <T,>(staff: EngageStaff, fn: (tx: postgres.TransactionSql) => Promise<T>) => engageAction(staff.userId, staff.brand.id, 'read', fn);

export function friendly(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => (i.path.length ? `${i.path.join(' ')}: ` : '') + i.message).join('; ').slice(0, 300);
  const msg = (e as Error)?.message ?? 'Something went wrong';
  if (/duplicate key/.test(msg)) return 'That record already exists.';
  return msg.slice(0, 400);
}

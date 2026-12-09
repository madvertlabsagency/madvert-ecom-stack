import 'server-only';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import { requireStaff, can, type BrandAccess, type Staff } from '@/core/auth';
import { asUser } from '@/core/db';
import { todayIn } from './periods';

export interface FinanceSettings { reporting_currency: string; fiscal_year_start_month: number; books_locked_through: string | null; advanced_mode: boolean; ai_enabled: boolean }
export type FinanceStaff = Staff & { brand: BrandAccess; settings: FinanceSettings; today: string };

/** Signed-in staff with finance access to the selected brand, and that brand's finance settings. */
export async function requireFinance(): Promise<FinanceStaff> {
  const s = await requireStaff();
  if (!s.brand) redirect('/profit/setup');
  if (!can(s.brand.role, 'finance')) redirect('/profit/setup?denied=1');
  const [settings] = await asUser(s.userId, (tx) => tx`
    select reporting_currency, fiscal_year_start_month, books_locked_through::text, advanced_mode, ai_enabled
      from profit.brand_settings where brand_id = ${s.brand!.id}`);
  if (!settings) redirect('/profit/setup');
  return { ...s, brand: s.brand, settings: settings as unknown as FinanceSettings, today: todayIn(s.brand.timezone) };
}

/** Turns any error into a short message a founder can act on. */
export function friendly(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => (i.path.length ? `${i.path.join(' ')}: ` : '') + i.message).join('; ').slice(0, 300);
  const msg = (e as Error)?.message ?? 'Something went wrong';
  if (/duplicate key/.test(msg)) return 'That record already exists.';
  return msg.slice(0, 300);
}

export const newKey = () => crypto.randomUUID();

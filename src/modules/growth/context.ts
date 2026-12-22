import 'server-only';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import { requireStaff, type BrandAccess, type Staff } from '@/core/auth';
import { asUser } from '@/core/db';
import { todayIn } from '@/modules/profit/periods';
import { CAPS, type Cap } from './access';

export interface GrowthSettings {
  is_demo: boolean; currency: string; ad_tax_bp: number; payment_fee_bp: number; cod_fee_bp: number; default_courier_cost_minor: string; default_rto_cost_minor: string;
  default_packaging_cost_minor: string; damage_rate_bp: number; monthly_opex_minor: string; target_cpa_minor: string | null; target_roas_bp: number | null; target_mer_bp: number | null;
  monthly_ad_budget_minor: string | null; monthly_revenue_target_minor: string | null; min_spend_minor: string; min_conversions: number; min_days: number;
  fatigue: Record<string, number>; alert_rules: Record<string, unknown>; health_weights: Record<string, number>;
  ai_enabled: boolean; ai_monthly_budget_cents: string | null; ai_model: string | null; live_writes_enabled: boolean; emergency_stop: boolean;
}
export type GrowthStaff = Staff & { brand: BrandAccess; settings: GrowthSettings; today: string; caps: Record<Cap, boolean> };

/** Signed-in staff with Growth access to the selected brand; sends to setup when Growth is not initialised. */
export async function requireGrowth(opts: { allowUninitialized?: boolean } = {}): Promise<GrowthStaff> {
  const s = await requireStaff();
  if (!s.brand) redirect('/setup');
  const { settings, caps } = await asUser(s.userId, async (tx) => {
    const [st] = await tx`select * from growth.settings where brand_id = ${s.brand!.id}`;
    const r = await tx.unsafe(`select ${CAPS.map((k) => `growth.can($1::uuid, '${k}') as "${k}"`).join(', ')}`, [s.brand!.id]);
    return { settings: st, caps: r[0] as unknown as Record<Cap, boolean> };
  });
  if (!caps.read) redirect('/marketing/setup?denied=1');
  if (!settings && !opts.allowUninitialized) redirect('/marketing/setup');
  return { ...s, brand: s.brand, settings: settings as unknown as GrowthSettings, today: todayIn(s.brand.timezone), caps };
}

export function friendly(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => (i.path.length ? `${i.path.join(' ')}: ` : '') + i.message).join('; ').slice(0, 300);
  const msg = (e as Error)?.message ?? 'Something went wrong';
  if (/duplicate key/.test(msg)) return 'That record already exists.';
  return msg.slice(0, 400);
}

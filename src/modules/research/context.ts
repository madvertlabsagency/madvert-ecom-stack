import 'server-only';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import type postgres from 'postgres';
import { requireStaff, type BrandAccess, type Staff } from '@/core/auth';
import { asUser } from '@/core/db';
import { todayIn } from '@/modules/profit/periods';
import { CAPS, researchAction, type Cap } from './access';

export interface ResearchSettings {
  is_demo: boolean; currency: string; scoring_profile: string; scoring_weights: Record<string, number>; default_markets: string[]; ai_enabled: boolean; ai_monthly_budget_cents: string | null;
  agent_provider: 'none' | 'anthropic_api' | 'managed_agents'; max_task_tokens: number; max_task_searches: number; max_task_minutes: number; stale_after_days: number;
}
export type ResearchStaff = Staff & { brand: BrandAccess; settings: ResearchSettings; today: string; caps: Record<Cap, boolean> };

/** Signed-in staff with Research access to the selected brand; sends to setup when Research is not initialised. */
export async function requireResearch(opts: { allowUninitialized?: boolean } = {}): Promise<ResearchStaff> {
  const s = await requireStaff();
  if (!s.brand) redirect('/setup');
  const { settings, caps } = await asUser(s.userId, async (tx) => {
    const [st] = await tx`select * from research.settings where brand_id = ${s.brand!.id}`;
    const r = await tx.unsafe(`select ${CAPS.map((k) => `research.can($1::uuid, '${k}') as "${k}"`).join(', ')}`, [s.brand!.id]);
    return { settings: st, caps: r[0] as unknown as Record<Cap, boolean> };
  });
  if (!caps.read) redirect('/research/setup?denied=1');
  if (!settings && !opts.allowUninitialized) redirect('/research/setup');
  return { ...s, brand: s.brand, settings: settings as unknown as ResearchSettings, today: todayIn(s.brand.timezone), caps };
}

/** Page reads with the 'read' capability checked in the database first (reads may join Profit, Supply and Growth). */
export const read = <T,>(staff: ResearchStaff, fn: (tx: postgres.TransactionSql) => Promise<T>) => researchAction(staff.userId, staff.brand.id, 'read', fn);

export function friendly(e: unknown): string {
  if (e instanceof ZodError) return e.issues.map((i) => (i.path.length ? `${i.path.join(' ')}: ` : '') + i.message).join('; ').slice(0, 300);
  const msg = (e as Error)?.message ?? 'Something went wrong';
  if (/research_opp_name_uq/.test(msg)) return 'An opportunity with this name already exists.';
  if (/research_competitor_(name|domain)_uq/.test(msg)) return 'This competitor is already in the database (same name or website).';
  if (/duplicate key/.test(msg)) return 'That record already exists.';
  return msg.slice(0, 400);
}

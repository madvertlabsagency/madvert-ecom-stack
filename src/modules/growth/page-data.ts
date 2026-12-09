import 'server-only';
import type postgres from 'postgres';
import { growthAction } from './access';
import type { GrowthStaff } from './context';
import { addDaysIso } from './metrics';

/** Reads for a page, with the 'read' capability checked in the database first. */
export const read = <T,>(staff: GrowthStaff, fn: (tx: postgres.TransactionSql) => Promise<T>) => growthAction(staff.userId, staff.brand.id, 'read', fn);

/** Period from ?p=7|30|90|mtd or ?from&to (validated). Default: last 30 days including today. */
export function periodFrom(sp: Record<string, string | undefined>, today: string) {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (sp.from && sp.to && iso.test(sp.from) && iso.test(sp.to) && sp.from <= sp.to) return { from: sp.from, to: sp.to > today ? today : sp.to, key: 'custom' };
  if (sp.p === 'mtd') return { from: `${today.slice(0, 8)}01`, to: today, key: 'mtd' };
  const n = ['7', '14', '30', '90'].includes(sp.p ?? '') ? Number(sp.p) : 30;
  return { from: addDaysIso(today, -(n - 1)), to: today, key: String(n) };
}
export const PERIODS = [['7', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['mtd', 'Month to date']] as const;

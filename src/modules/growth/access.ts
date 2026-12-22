import 'server-only';
import type postgres from 'postgres';
import { db } from '@/core/db';

export type Cap = 'read' | 'operate' | 'approve' | 'configure' | 'finance';
export const CAPS: Cap[] = ['read', 'operate', 'approve', 'configure', 'finance'];
export interface Ctx { brandId: string; userId: string | null; today: string }

/**
 * Like supplyAction: the Growth capability is checked inside the database with the user's own claims (growth.can), then
 * the work runs with the server role in one transaction. Reads use the same path ('read') because marketing views join
 * Profit costs, Supply stock and Track deliveries that each department's RLS would otherwise hide from marketers; the
 * page then shows money figures only to roles with the 'finance' capability.
 */
export async function growthAction<T>(userId: string, brandId: string, cap: Cap, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    await tx`set local role authenticated`;
    const [ok] = await tx`select growth.can(${brandId}, ${cap}) as ok`;
    if (!ok?.ok) throw new Error('You do not have permission for this action.');
    await tx`reset role`;
    return fn(tx);
  }) as Promise<T>;
}

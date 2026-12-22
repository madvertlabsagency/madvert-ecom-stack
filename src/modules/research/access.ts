import 'server-only';
import type postgres from 'postgres';
import { db } from '@/core/db';

export type Cap = 'read' | 'operate' | 'approve' | 'compliance' | 'configure' | 'finance';
export const CAPS: Cap[] = ['read', 'operate', 'approve', 'compliance', 'configure', 'finance'];
export interface Ctx { brandId: string; userId: string | null; today: string }

/**
 * Like growthAction: the Research capability is checked inside the database with the user's own claims (research.can),
 * then the work runs with the server role in one transaction. `also` adds checks in other departments with the same
 * claims, e.g. transferring a supplier candidate also needs Supply's 'procure' capability.
 */
export async function researchAction<T>(userId: string, brandId: string, cap: Cap, fn: (tx: postgres.TransactionSql) => Promise<T>, also: { supply?: string; growth?: string } = {}): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    await tx`set local role authenticated`;
    const [ok] = await tx`select research.can(${brandId}, ${cap}) as ok`;
    if (!ok?.ok) throw new Error('You do not have permission for this action.');
    if (also.supply) { const [s] = await tx`select supply.can(${brandId}, ${also.supply}) as ok`; if (!s?.ok) throw new Error('This also needs the Supply permission to ' + also.supply + '.'); }
    if (also.growth) { const [g] = await tx`select growth.can(${brandId}, ${also.growth}) as ok`; if (!g?.ok) throw new Error('This also needs the Marketing permission to ' + also.growth + '.'); }
    await tx`reset role`;
    return fn(tx);
  }) as Promise<T>;
}

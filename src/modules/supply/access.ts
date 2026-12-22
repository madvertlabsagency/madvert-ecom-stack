import 'server-only';
import type postgres from 'postgres';
import { db } from '@/core/db';

export type Cap = 'read' | 'operate' | 'procure' | 'produce' | 'quality' | 'approve' | 'configure' | 'finance';
export interface Ctx { brandId: string; userId: string | null; today: string }

/**
 * Like staffAction, with Supply capabilities: the capability is checked inside the database with the user's own
 * claims (supply.can), then the operation runs with the server role in one transaction. The user's id stays in the
 * claims, so core.write_audit attributes entries to them.
 */
export async function supplyAction<T>(userId: string, brandId: string, cap: Cap, fn: (tx: postgres.TransactionSql) => Promise<T>, warehouseId?: string | null): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    await tx`set local role authenticated`;
    const [ok] = await tx`select supply.can(${brandId}, ${cap}, ${warehouseId ?? null}) as ok`;
    if (!ok?.ok) throw new Error('You do not have permission for this action.');
    await tx`reset role`;
    return fn(tx);
  }) as Promise<T>;
}

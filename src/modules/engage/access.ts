import 'server-only';
import type postgres from 'postgres';
import { db } from '@/core/db';

export type Cap = 'read' | 'operate' | 'approve' | 'configure' | 'finance' | 'contact';
export const CAPS: Cap[] = ['read', 'operate', 'approve', 'configure', 'finance', 'contact'];
export interface Ctx { brandId: string; userId: string | null; today: string }

/**
 * Like growthAction: the Engage capability is checked inside the database with the user's own claims (engage.can),
 * then the work runs with the server role in one transaction. Reads that join Track orders use this path ('read')
 * because support and CRM staff need order facts that Track's own RLS limits to its roles; contact details are
 * still only loaded when the user has 'contact', and money only shown with 'finance'.
 */
export async function engageAction<T>(userId: string, brandId: string, cap: Cap, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    await tx`set local role authenticated`;
    const [ok] = await tx`select engage.can(${brandId}, ${cap}) as ok`;
    if (!ok?.ok) throw new Error('You do not have permission for this action.');
    await tx`reset role`;
    return fn(tx);
  }) as Promise<T>;
}

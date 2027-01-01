import 'server-only';
import type postgres from 'postgres';
import { db } from '@/core/db';
import type { Cap as GrowthCap, Ctx } from '@/modules/growth/access';

/** 'admin' (team and projects) is only ever true for a core owner or admin of the project. */
export type Cap = GrowthCap | 'admin';
export const CAPS: Cap[] = ['read', 'operate', 'approve', 'configure', 'finance', 'admin'];
export type { Ctx };

/** Like growthAction, with lens.can(): core roles plus the people added to this project only (lens.members). */
export async function lensAction<T>(userId: string, brandId: string, cap: Cap, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return db().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`;
    await tx`set local role authenticated`;
    const [ok] = await tx`select lens.can(${brandId}, ${cap}) as ok`;
    if (!ok?.ok) throw new Error('You do not have permission for this action.');
    await tx`reset role`;
    return fn(tx);
  }) as Promise<T>;
}

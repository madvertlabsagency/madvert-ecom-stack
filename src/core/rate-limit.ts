import type { Tx } from './db';

/** Fixed-window limiter stored in Postgres (works across serverless instances). */
export async function allow(tx: Tx, bucket: string, windowSeconds: number, max: number): Promise<boolean> {
  const [row] = await tx`select core.rate_limit_hit(${bucket}, ${windowSeconds}, ${max}) as ok`;
  return Boolean(row?.ok);
}

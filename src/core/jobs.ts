import type { Tx } from './db';

export interface EnqueueOptions {
  brandId?: string | null;
  idempotencyKey?: string;
  runAt?: Date;
  priority?: number;
  maxAttempts?: number;
}

/**
 * Durable job queue on Postgres. Insert is idempotent by key; a duplicate enqueue is a no-op.
 * Jobs are claimed with FOR UPDATE SKIP LOCKED (core.claim_jobs) by /api/jobs/run, which is
 * triggered by Vercel Cron and Supabase Cron, and kicked right after webhooks are stored.
 */
export async function enqueue(tx: Tx, type: string, payload: Record<string, unknown>, o: EnqueueOptions = {}): Promise<boolean> {
  const rows = await tx`
    insert into core.background_jobs (brand_id, type, payload, idempotency_key, run_at, priority, max_attempts)
    values (${o.brandId ?? null}, ${type}, ${tx.json(payload as never)}, ${o.idempotencyKey ?? null},
            ${o.runAt ?? new Date()}, ${o.priority ?? 100}, ${o.maxAttempts ?? 6})
    on conflict (idempotency_key) do nothing
    returning id`;
  return rows.length > 0;
}

/** Exponential backoff with a cap: 30s, 2m, 8m, 32m, 2h, 2h... */
export function backoffSeconds(attempt: number): number {
  return Math.min(30 * 4 ** Math.max(attempt - 1, 0), 7200);
}

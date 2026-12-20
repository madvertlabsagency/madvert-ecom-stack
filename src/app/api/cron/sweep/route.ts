import { NextResponse } from 'next/server';
import { asSystem } from '@/core/db';
import { enqueue } from '@/core/jobs';
import { isCronAuthorized } from '@/core/cron-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every 15 minutes: queue the automation sweep (SLA, stale tracking, COD) and apply data retention. */
async function run(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const slot = Math.floor(Date.now() / 900_000);
  const out = await asSystem(async (tx) => {
    const queued = await enqueue(tx, 'automation.sweep', {}, { idempotencyKey: `sweep:${slot}`, priority: 90, maxAttempts: 2 });
    const [r] = await tx`select track.apply_retention(120) as cleared`;
    return { queued, retentionCleared: r?.cleared ?? 0 };
  });
  return NextResponse.json(out);
}
export const GET = run;
export const POST = run;

import { NextResponse } from 'next/server';
import { isCronAuthorized } from '@/core/cron-auth';
import { runJobs } from '@/modules/track/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Durable job worker. Triggered every minute (Vercel Cron and/or Supabase Cron). */
async function run(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const result = await runJobs(`cron-${Date.now()}`, 50_000, 10);
  return NextResponse.json(result);
}
export const GET = run;
export const POST = run;

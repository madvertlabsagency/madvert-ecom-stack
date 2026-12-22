import { NextResponse } from 'next/server';
import { isCronAuthorized } from '@/core/cron-auth';
import { isLeanMode, leanShops } from '@/modules/track/lean/config';
import { syncInstaToKlaviyo, type SyncResult } from '@/modules/track/lean/klaviyo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Lean mode: courier status changes from InstaWorld → Klaviyo events. Called every 30 minutes by
 * .github/workflows/insta-klaviyo.yml with `Authorization: Bearer $CRON_SECRET`. `?minutes=` sets the look-back
 * window (default 120, max 1440); overlaps are harmless because Klaviyo de-duplicates on unique_id.
 */
async function run(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isLeanMode()) return NextResponse.json({ error: 'lean_mode_only' }, { status: 404 });
  const m = Number(new URL(req.url).searchParams.get('minutes') ?? 120);
  const minutes = Number.isFinite(m) ? Math.min(Math.max(Math.round(m), 15), 1440) : 120;
  const results: (SyncResult | { shop: string; error: string })[] = [];
  for (const s of leanShops()) {
    try { results.push(await syncInstaToKlaviyo(s, minutes)); }
    catch (err) { results.push({ shop: s.shop, error: (err as Error).message }); }
  }
  return NextResponse.json({ ok: results.every((r) => !('error' in r)), minutes, results });
}
export const GET = run;
export const POST = run;

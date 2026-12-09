import { NextResponse } from 'next/server';
import { isCronAuthorized } from '@/core/cron-auth';
import { asSystem } from '@/core/db';
import { depsFromEnv, syncBrand } from '@/modules/profit/sheets/google';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Pushes approved records to each connected brand's Google Sheet. Scheduled in vercel.json; retries on the next run. */
async function run(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const deps = depsFromEnv();
  if (!deps) return NextResponse.json({ skipped: 'GOOGLE_SERVICE_ACCOUNT_JSON not configured' });
  const brands = await asSystem((tx) => tx`select c.brand_id from profit.sheet_connections c where c.status = 'verified'
                                            and exists (select 1 from profit.sheet_outbox o where o.brand_id = c.brand_id and o.status in ('pending', 'failed') and o.attempts < 10)`);
  const results: Record<string, unknown> = {};
  for (const b of brands) results[b.brand_id] = await asSystem((tx) => syncBrand(tx, b.brand_id, deps));
  return NextResponse.json({ brands: brands.length, results });
}
export const GET = run;
export const POST = run;

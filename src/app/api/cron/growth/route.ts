import { NextResponse } from 'next/server';
import { isCronAuthorized } from '@/core/cron-auth';
import { asSystem } from '@/core/db';
import { metaDepsFromEnv, syncMetaAccount } from '@/modules/growth/providers/meta';
import { syncOwnCreatives } from '@/modules/lens/meta-creatives';
import { runAlerts } from '@/modules/growth/alerts';
import { enqueueGrowthSnapshot, syncGrowthSheet } from '@/modules/growth/sheets';
import { depsFromEnv } from '@/modules/profit/sheets/google';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const todayIn = (tz: string | null) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Karachi' }).format(new Date());

/**
 * Marketing refresh: pulls the last 3 days from every connected (verified) Meta account (recent days are restated
 * by Meta), then recomputes alerts and the Sheets mirror for every initialized brand. Read-only toward ad platforms.
 */
async function run(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const meta = metaDepsFromEnv();
  const accounts = await asSystem((tx) => tx`select a.id, a.brand_id, b.timezone from growth.ad_accounts a join core.brands b on b.id = a.brand_id where a.provider = 'meta' and a.status = 'connected'`);
  const out: Record<string, unknown> = {};
  for (const a of accounts) out[a.id] = await asSystem((tx) => syncMetaAccount(tx, a.id, meta, { today: todayIn(a.timezone), days: 3 }));
  // Ad pictures and text for Madvert Lens. A failure here must not lose the results saved above.
  for (const a of accounts) await asSystem((tx) => syncOwnCreatives(tx, a.id, meta)).catch((e) => console.error('lens creatives', (e as Error).message));
  const brands = await asSystem((tx) => tx`select s.brand_id, b.timezone from growth.settings s join core.brands b on b.id = s.brand_id`);
  const sheets = depsFromEnv();
  const alerts: Record<string, unknown> = {};
  for (const b of brands) {
    alerts[b.brand_id] = await asSystem((tx) => runAlerts(tx, b.brand_id, todayIn(b.timezone))).catch((e) => ({ error: (e as Error).message }));
    if (sheets) await asSystem(async (tx) => {
      const [c] = await tx`select 1 from growth.sheet_connections where brand_id = ${b.brand_id} and status = 'verified'`;
      if (c) { await enqueueGrowthSnapshot(tx, b.brand_id, todayIn(b.timezone)); await syncGrowthSheet(tx, b.brand_id, sheets); }
    }).catch(() => undefined);
  }
  return NextResponse.json({ accounts: accounts.length, sync: out, alerts });
}
export const GET = run;
export const POST = run;

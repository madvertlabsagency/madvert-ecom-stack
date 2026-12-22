import { NextResponse } from 'next/server';
import { isCronAuthorized } from '@/core/cron-auth';
import { asSystem } from '@/core/db';
import { isDue, runAlerts } from '@/modules/research/alerts';
import { snapshotWatchlist } from '@/modules/research/monitor';
import { anthropicDeps, runQueuedTasks } from '@/modules/research/agents';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const todayIn = (tz: string | null) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Karachi' }).format(new Date());

/**
 * Research worker: per brand, runs scheduled jobs that are due (alerts incl. stale research; watchlist snapshots of public
 * homepages, robots.txt respected), then continues queued research-agent tasks within this invocation's time budget.
 * Tasks resume from saved state on the next run, so a long task spans several invocations.
 */
async function run(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const started = Date.now();
  const jobs = await asSystem((tx) => tx`select s.brand_id, s.job, s.cadence, s.last_run_at, b.timezone from research.schedules s join core.brands b on b.id = s.brand_id where s.cadence <> 'off'`);
  const out: Record<string, unknown> = {};
  for (const j of jobs) {
    if (!isDue(j.cadence, j.last_run_at)) continue;
    const key = `${j.brand_id}:${j.job}`;
    try {
      if (j.job === 'alerts' || j.job === 'stale_research') out[key] = await asSystem((tx) => runAlerts(tx, j.brand_id, todayIn(j.timezone)));
      else if (j.job === 'watchlist_snapshots') out[key] = await asSystem((tx) => snapshotWatchlist(tx, j.brand_id, { fetch }));
      else {
        await asSystem((tx) => tx`update research.schedules set last_run_at = now(), last_result = 'Not built yet: no digest is generated (see FEATURE_CHECKLIST.md)' where brand_id = ${j.brand_id} and job = ${j.job}`);
        out[key] = 'not_built';
      }
    } catch (e) { out[key] = { error: (e as Error).message }; }
  }
  const remaining = 280_000 - (Date.now() - started);
  const tasks = remaining > 30_000 ? await runQueuedTasks(asSystem, anthropicDeps(), remaining - 20_000) : {};
  return NextResponse.json({ jobs: out, tasks });
}
export const GET = run;
export const POST = run;

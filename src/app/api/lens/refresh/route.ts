import { after, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/core/cron-auth';
import { asSystem } from '@/core/db';
import { endRefresh, lostRefresh, stepRefresh } from '@/modules/lens/refresh';
import { startStep } from '@/modules/lens/refresh-start';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Internal: works on a run that a person started, and starts itself again until it is finished. */
export async function POST(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = ((await req.json().catch(() => null)) as { id?: string } | null)?.id ?? '';
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  after(() => work(id));
  return NextResponse.json({ ok: true }, { status: 202 });
}
/** Daily: picks up a collection from the last day whose next step got lost. It never starts a new one. */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = await asSystem((tx) => lostRefresh(tx));
  if (id) after(() => work(id));
  return NextResponse.json({ ok: true, resumed: !!id });
}
async function work(id: string) {
  try { if ((await stepRefresh(id, { budgetMs: 150_000 })) === 'more') await startStep(id); }
  catch (e) { console.error('lens refresh', (e as Error).message); await asSystem((tx) => endRefresh(tx, id, 'failed', 'It stopped because of an error in this app.')); }
}

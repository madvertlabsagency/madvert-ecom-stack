import { NextResponse } from 'next/server';
import { asSystem } from '@/core/db';
import { brandForKey, IngestSchema, ingestCompetitor, ingestOwn } from '@/modules/lens/ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Collector endpoint: `Authorization: Bearer lens_…`. The key decides the brand; the body cannot name another one. */
export async function POST(req: Request) {
  const key = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? '';
  const brandId = await asSystem((tx) => brandForKey(tx, key));
  if (!brandId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const parsed = IngestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'invalid', issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  const d = parsed.data;
  try {
    return NextResponse.json({ ok: true, ...(await asSystem<object>((tx) => (d.kind === 'competitor' ? ingestCompetitor(tx, brandId, d) : ingestOwn(tx, brandId, d)))) });
  } catch (e) {
    const message = (e as Error).message.slice(0, 300);
    await asSystem((tx) => tx`insert into lens.runs (brand_id, source, kind, status, message) values (${brandId}, ${d.source}, ${d.kind}, 'error', ${message})`);
    return NextResponse.json({ error: 'The data could not be saved. See Lens settings for the reason.' }, { status: 422 });
  }
}
/** What the collector should fetch: tracked brands and brands somebody asked for. */
export async function GET(req: Request) {
  const key = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? '';
  const out = await asSystem(async (tx) => {
    const brandId = await brandForKey(tx, key);
    return brandId ? tx`select page_id, name, domain, status, last_synced_at from lens.competitors where brand_id = ${brandId} and status <> 'paused' order by name` : null;
  });
  return out ? NextResponse.json({ competitors: out }) : NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

import { NextResponse } from 'next/server';
import { asSystem } from '@/core/db';
import { brandForKey, IngestSchema, ingestCompetitor, ingestOwn, ingestPublic, ingestTranscripts } from '@/modules/lens/ingest';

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
    return NextResponse.json({ ok: true, ...(await asSystem<object>((tx) => (d.kind === 'competitor' ? ingestCompetitor(tx, brandId, d) : d.kind === 'own' ? ingestOwn(tx, brandId, d) : d.kind === 'transcripts' ? ingestTranscripts(tx, brandId, d) : ingestPublic(tx, brandId, d)))) });
  } catch (e) {
    const message = (e as Error).message.slice(0, 300);
    await asSystem((tx) => tx`insert into lens.runs (brand_id, source, kind, status, message) values (${brandId}, ${d.source}, ${d.kind}, 'error', ${message})`);
    return NextResponse.json({ error: 'The data could not be saved. See Settings for the reason.' }, { status: 422 });
  }
}
/** What the collector should fetch: followed brands, brands waiting for their first ads, and videos somebody wants a transcript of. */
export async function GET(req: Request) {
  const key = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? '';
  const out = await asSystem(async (tx) => {
    const brandId = await brandForKey(tx, key);
    if (!brandId) return null;
    // The key belongs to the agency's collector, so it also sees what its other projects in the same organization wait for.
    return { competitors: await tx`select distinct on (coalesce(c.page_id, c.motion_id, c.id::text)) c.page_id, c.motion_id, c.name, c.domain, c.status, c.kind, c.last_synced_at, c.data_through::text from lens.competitors c join core.brands b on b.id = c.brand_id
        where c.status <> 'paused' and b.organization_id = (select organization_id from core.brands where id = ${brandId}) order by coalesce(c.page_id, c.motion_id, c.id::text), c.last_synced_at nulls first`,
      transcripts: await tx`select distinct a.external_id, a.source_ref from lens.competitor_ads a join core.brands b on b.id = a.brand_id where a.transcript_state = 'requested' and a.source_ref is not null and b.organization_id = (select organization_id from core.brands where id = ${brandId}) limit 60` };
  });
  return out ? NextResponse.json(out) : NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

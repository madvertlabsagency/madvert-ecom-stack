import { requireResearch, read } from '@/modules/research/context';
import { STAGES } from '@/modules/research/operations';
import { PageHeader } from '@/components/ui';
import { Flash, VerdictBadge, Score, human, Fictional } from '@/components/research/ui';

export const metadata = { title: 'Validation pipeline' };
export default async function Validation({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const rows = await read(staff, (tx) => tx`select o.id, o.code, o.name, o.stage, o.verdict, o.score, o.coverage, o.is_fictional, o.shortlisted,
      (select max(created_at) from research.stage_events e where e.opportunity_id = o.id)::date::text as since
    from research.opportunities o where brand_id = ${staff.brand.id} order by o.score desc nulls last`);
  const cols = [...STAGES, 'rejected'] as string[];
  return (
    <>
      <PageHeader title="Validation pipeline" description="Idea → initial research → demand → competitors → unit economics → suppliers → samples → customer testing → compliance review → approved. Open a card to move it; each step checks its gate." />
      <Flash sp={sp} />
      <div className="flex gap-3 overflow-x-auto pb-4">
        {cols.map((c) => { const items = rows.filter((r) => r.stage === c); return (
          <div key={c} className="w-60 shrink-0 rounded-xl border border-line bg-canvas">
            <div className="flex items-center justify-between border-b border-line px-3 py-2"><p className="text-xs font-bold">{human(c)}</p><span className="text-[11px] text-muted">{items.length}</span></div>
            <div className="space-y-2 p-2">{items.map((o) => (
              <a key={o.id} href={`/research/opportunities/${o.id}#stage`} className="block rounded-lg border border-line bg-surface p-2.5 hover:border-electric">
                <p className="text-[11px] text-muted">{o.code}{o.shortlisted ? ' · shortlisted' : ''} <Fictional on={o.is_fictional} /></p>
                <p className="text-sm font-semibold leading-snug">{o.name}</p>
                <div className="mt-1 flex items-center justify-between gap-2"><Score score={o.score} coverage={o.coverage} /><VerdictBadge v={o.verdict} /></div>
                <p className="mt-1 text-[10px] text-muted">In stage since {o.since ?? '—'}</p>
              </a>))}
              {items.length === 0 && <p className="px-1 py-3 text-center text-[11px] text-muted">Empty</p>}
            </div>
          </div>); })}
      </div>
    </>
  );
}

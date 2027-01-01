import { notFound } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { PrintButton, ShareButton } from '@/components/lens/client';
import { ConfirmButton } from '@/components/admin/client';
import { TEMPLATES } from '@/modules/lens/templates';
import { AdCard, Grid, Nothing, Panel, Title } from '@/components/lens/ui';
import { deleteBoardAction, removeFromBoardAction } from '../../actions';

export const metadata = { title: 'Board' };
export default async function Board({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { b, items, ads } = await read(st, async (tx) => { const [b] = await tx`select name, description, template from lens.boards where id = ${id} and brand_id = ${st.brand.id}`; return { b, items: await tx<{ id: string; ad_id: string; note: string | null }[]>`select id, ad_id, note from lens.board_items where board_id = ${id} and brand_id = ${st.brand.id} order by created_at desc`, ads: await competitorAds(tx, st.brand.id, st.lens.winner_days) }; });
  if (!b) notFound();
  const by = new Map(ads.map((a) => [a.id, a])), t = TEMPLATES.find((x) => x.key === b.template);
  return (
    <>
      <Title eyebrow="Board" title={b.name} actions={<><ShareButton /><PrintButton />{st.caps.operate && <form action={deleteBoardAction}><input type="hidden" name="id" value={id} /><ConfirmButton message="Yes, delete this board" className="lens-pill">Delete board</ConfirmButton></form>}</>}>{b.description}</Title>
      <Flash sp={sp} />
      {t && <Panel title="How to use this board"><ol className="grid gap-3 text-sm md:grid-cols-3">{[['Watch', 'Open three ads and watch only the first three seconds. Note what made you stay.'], ['Learn', t.use], ['Make yours', 'Open the best one and press Create same for us. You get a brief in your own words.']].map(([h, x], n) => <li key={h} className="flex gap-3"><span className="lens-ico !size-8 !rounded-lg text-sm font-extrabold">{n + 1}</span><span><b className="block">{h}</b>{x}</span></li>)}</ol></Panel>}
      {items.length ? <Grid>{items.map((i) => by.get(i.ad_id) && <AdCard key={i.id} ad={by.get(i.ad_id)!}>{i.note && <p className="mb-2 text-xs">{i.note}</p>}{st.caps.operate && <form action={removeFromBoardAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="boardId" value={id} /><button className="text-xs font-semibold text-muted hover:underline">Remove</button></form>}</AdCard>)}</Grid> : <Nothing title="This board is empty">Open a competitor ad and choose Save to board.</Nothing>}
    </>
  );
}

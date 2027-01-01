import { notFound } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { ShareButton } from '@/components/lens/client';
import { AdCard, Grid, Nothing, Title } from '@/components/lens/ui';
import { removeFromBoardAction } from '../../actions';

export const metadata = { title: 'Board' };
export default async function Board({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { b, items, ads } = await read(st, async (tx) => { const [b] = await tx`select name, description from lens.boards where id = ${id} and brand_id = ${st.brand.id}`; return { b, items: await tx<{ id: string; ad_id: string; note: string | null }[]>`select id, ad_id, note from lens.board_items where board_id = ${id} and brand_id = ${st.brand.id} order by created_at desc`, ads: await competitorAds(tx, st.brand.id, st.lens.winner_days) }; });
  if (!b) notFound();
  const by = new Map(ads.map((a) => [a.id, a]));
  return (
    <>
      <Title eyebrow="Board" title={b.name} actions={<ShareButton />}>{b.description}</Title>
      <Flash sp={sp} />
      {items.length ? <Grid>{items.map((i) => by.get(i.ad_id) && <AdCard key={i.id} ad={by.get(i.ad_id)!}>{i.note && <p className="mb-2 text-xs">{i.note}</p>}<form action={removeFromBoardAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="boardId" value={id} /><button className="text-xs font-semibold text-muted hover:underline">Remove</button></form></AdCard>)}</Grid> : <Nothing title="This board is empty">Open a competitor ad and choose Save to board.</Nothing>}
    </>
  );
}

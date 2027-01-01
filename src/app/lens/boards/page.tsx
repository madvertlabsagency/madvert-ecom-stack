import { requireLens, read } from '@/modules/lens/context';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label } from '@/components/ui';
import { Nothing, Panel, Title } from '@/components/lens/ui';
import { Media } from '@/components/lens/client';
import { createBoardAction } from '../actions';

export const metadata = { title: 'Boards' };
export default async function Boards({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  const rows = await read(st, (tx) => tx<{ id: string; name: string; description: string | null; n: number; media: { img: string | null; video: string | null }[] | null }[]>`select b.id, b.name, b.description, (select count(*)::int from lens.board_items i where i.board_id = b.id) as n,
    (select jsonb_agg(x) from (select case when a.format = 'video' then a.thumb_url else coalesce(a.media_url, a.thumb_url) end as img, case when a.format = 'video' then a.media_url end as video from lens.board_items i join lens.competitor_ads a on a.id = i.ad_id where i.board_id = b.id order by i.created_at desc limit 4) x) as media
    from lens.boards b where b.brand_id = ${st.brand.id} order by b.created_at desc`);
  return (
    <>
      <Title eyebrow="Competitors" title="Boards">Collect ads worth learning from, with a note on what to learn.</Title>
      <Flash sp={sp} />
      {rows.length ? <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{rows.map((b) => <a key={b.id} href={`/lens/boards/${b.id}`} className="lens-card lift p-3"><span className="grid grid-cols-2 gap-1.5">{Array.from({ length: 4 }, (_, i) => b.media?.[i] ? <Media key={i} {...b.media[i]} alt="" className="aspect-square rounded-xl" /> : <span key={i} className="lens-noimg aspect-square rounded-xl" />)}</span><span className="mt-3 block px-1 font-extrabold">{b.name}</span><span className="block px-1 pb-1 text-xs text-muted">{b.n} ad{b.n === 1 ? '' : 's'}{b.description ? `. ${b.description}` : ''}</span></a>)}</div> : <Nothing title="No boards yet">Create one here, or open any competitor ad and save it.</Nothing>}
      <div id="new"><Panel title="New board"><form action={createBoardAction} className="grid items-end gap-3 sm:grid-cols-[1fr_2fr_auto]"><Label>Name<Input name="name" required maxLength={120} /></Label><Label>What it is for<Input name="description" maxLength={300} /></Label><Button disabled={!st.caps.operate}>Create board</Button></form></Panel></div>
    </>
  );
}

import { BadgePercent, Brain, CircleHelp, Eye, Film, Heart, Image as Img, Route, ShieldCheck, Sparkles, Users, Zap, type LucideIcon } from 'lucide-react';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { templatePicks, TEMPLATES } from '@/modules/lens/templates';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label } from '@/components/ui';
import { mediaOf, Nothing, Title } from '@/components/lens/ui';
import { Dialog, Media } from '@/components/lens/client';
import { createBoardAction, templateAction } from '../actions';

export const metadata = { title: 'Boards' };
const ICON: Record<string, LucideIcon> = { brain: Brain, eye: Eye, route: Route, shield: ShieldCheck, tag: BadgePercent, help: CircleHelp, users: Users, zap: Zap, film: Film, image: Img, spark: Sparkles, heart: Heart };
export default async function Boards({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  const { rows, ads } = await read(st, async (tx) => ({ rows: await tx<{ id: string; name: string; description: string | null; template: string | null; n: number; media: { img: string | null; video: string | null }[] | null }[]>`select b.id, b.name, b.description, b.template, (select count(*)::int from lens.board_items i where i.board_id = b.id) as n,
    (select jsonb_agg(x) from (select case when a.format = 'video' then a.thumb_url else coalesce(a.media_url, a.thumb_url) end as img, case when a.format = 'video' then a.media_url end as video from lens.board_items i join lens.competitor_ads a on a.id = i.ad_id where i.board_id = b.id order by i.created_at desc limit 4) x) as media
    from lens.boards b where b.brand_id = ${st.brand.id} order by b.created_at desc`, ads: await competitorAds(tx, st.brand.id, st.lens.winner_days) }));
  const ready = TEMPLATES.filter((t) => !rows.some((r) => r.template === t.key)).map((t) => ({ t, picks: templatePicks(ads, t) })).filter((x) => x.picks.length >= 3);
  return (
    <>
      <Title eyebrow="Competitors" title="Boards" actions={st.caps.operate && <Dialog label="New board" title="New board"><form action={createBoardAction} className="grid gap-4"><Label>Name<Input name="name" required maxLength={120} placeholder="Ideas for February" /></Label><Label>What it is for<Input name="description" maxLength={300} /></Label><div><Button>Create board</Button></div></form></Dialog>}>Collect ads worth learning from, with a note on what to learn.</Title>
      <Flash sp={sp} />
      {rows.length ? <div className="mb-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{rows.map((b) => <a key={b.id} href={`/lens/boards/${b.id}`} className="lens-card lift p-3"><span className="grid grid-cols-2 gap-1.5">{Array.from({ length: 4 }, (_, i) => b.media?.[i] ? <Media key={i} {...b.media[i]} alt="" className="aspect-square rounded-xl" /> : <span key={i} className="lens-noimg aspect-square rounded-xl" />)}</span><span className="mt-3 block px-1 font-extrabold">{b.name}</span><span className="line-clamp-2 px-1 pb-1 text-xs text-muted">{b.n} ad{b.n === 1 ? '' : 's'}{b.description ? `. ${b.description}` : ''}</span></a>)}</div> : <Nothing title="No boards yet">Start with a template below: it opens already filled with real ads. Or open any ad and save it.</Nothing>}
      {ready.length > 0 && <><h2 className="text-lg font-extrabold tracking-tight">Start from a template</h2><p className="mb-4 text-sm text-muted">Each one teaches one thing and comes with real example ads from the brands you follow.</p>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{ready.map(({ t, picks }) => { const I = ICON[t.icon] ?? Sparkles; return <article key={t.key} className="lens-card flex flex-col p-4"><div className="flex items-center gap-3"><span className="lens-ico"><I aria-hidden className="size-4.5" /></span><div><h3 className="font-extrabold">{t.name}</h3><p className="text-[11px] text-muted">{picks.length} example ads</p></div></div><p className="my-3 text-[13px]">{t.teach}</p><div className="mt-auto flex gap-1.5">{picks.slice(0, 4).map(({ ad }) => <a key={ad.id} href={`/lens/ads/${ad.id}`} className="w-1/4"><Media {...mediaOf(ad)} alt={ad.headline ?? ad.competitor} className="aspect-[4/5] rounded-lg" /></a>)}</div><form action={templateAction} className="mt-3.5"><input type="hidden" name="key" value={t.key} /><Button size="sm" className="w-full" disabled={!st.caps.operate}>Use this board</Button></form></article>; })}</div></>}
    </>
  );
}

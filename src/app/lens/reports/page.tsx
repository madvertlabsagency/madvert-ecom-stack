import { BarChart3, FileText, Heart, Image as Img, Layers, Magnet, Medal, MessageSquareText, MousePointerClick, Palette, Radio, Rocket, Ruler, Shapes, ShoppingCart, SplitSquareHorizontal, Tag, Timer, TrendingUp, Trophy, Type, UserRound, Video, type LucideIcon } from 'lucide-react';
import { requireLens, read } from '@/modules/lens/context';
import { flat } from '@/modules/lens/metrics';
import { PRESETS, reportHref } from '@/modules/lens/reports';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Select } from '@/components/ui';
import { Dialog } from '@/components/lens/client';
import { Panel, Title } from '@/components/lens/ui';
import { deleteViewAction, saveViewAction } from '../actions';

export const metadata = { title: 'Reports' };
const ICON: Record<string, LucideIcon> = { trophy: Trophy, radio: Radio, magnet: Magnet, timer: Timer, pointer: MousePointerClick, text: Type, heart: Heart, cart: ShoppingCart, trend: TrendingUp, video: Video, image: Img, shapes: Shapes, page: FileText, ruler: Ruler, message: MessageSquareText, tag: Tag, user: UserRound, palette: Palette, layers: Layers, rocket: Rocket, medal: Medal, split: SplitSquareHorizontal };
const KINDS = ['Top performers', 'Comparisons', 'Launches and trends'] as const;
const COMP: [string, string, string][] = [['Competitor winners', 'Ads that kept running.', '/lens/discover?tier=winner&sort=longest'], ['New competitor tests', 'The newest launches first.', '/lens/discover?status=active&sort=newest'], ['Competitor videos that lasted', 'Videos that ran for 30 days or more.', '/lens/discover?format=video&days=30']];
export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  const views = await read(st, (tx) => tx<{ id: string; name: string; path: string }[]>`select id, name, path from lens.saved_views where brand_id = ${st.brand.id} order by name`);
  return (
    <>
      <Title eyebrow="Your ads" title="Reports" actions={st.caps.operate && <Dialog label="Create report" title="Create a report"><form action={saveViewAction} className="grid gap-5">
        <p className="text-sm text-muted">Pick a starting point. You can change dates, groups, filters and metrics afterwards and save again.</p>
        {KINDS.map((k) => <fieldset key={k}><legend className="lens-eyebrow mb-2">{k}</legend><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(PRESETS).filter(([, p]) => p.kind === k).map(([key, p], i) => <label key={key} className="lens-tile cursor-pointer !items-center !p-3 has-checked:outline-2 has-checked:outline-electric"><input type="radio" name="path" value={reportHref(key)} required defaultChecked={k === 'Top performers' && i === 0} /><span className="text-sm font-bold">{p.title}</span></label>)}</div></fieldset>)}
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_12rem_auto]"><Label>Report name<Input name="name" required maxLength={120} placeholder="Weekly client report" /></Label><Label>Dates<Select name="p" defaultValue="30"><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></Select></Label><Button>Create</Button></div></form></Dialog>}>Each report answers one question. Open it, change the view, save it, or print it for a client.</Title>
      <Flash sp={sp} />
      {views.length > 0 && <Panel title="Saved by your team"><ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{views.map((v) => <li key={v.id} className="lens-row"><BarChart3 aria-hidden className="size-4 text-electric" /><a href={v.path} className="min-w-0 flex-1 truncate font-bold">{v.name}</a>{st.caps.operate && <form action={deleteViewAction}><input type="hidden" name="id" value={v.id} /><button className="text-xs font-semibold text-muted hover:underline" aria-label={`Remove ${v.name}`}>Remove</button></form>}</li>)}</ul></Panel>}
      {KINDS.map((k) => <section key={k} className="mb-7"><h2 className="mb-3 text-base font-extrabold tracking-tight">{k}</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(PRESETS).filter(([, p]) => p.kind === k).map(([key, p]) => { const I = ICON[p.icon] ?? BarChart3; return <a key={key} href={reportHref(key)} className="lens-tile lift"><span className="lens-ico"><I aria-hidden className="size-4.5" /></span><span className="min-w-0"><b className="block">{p.title}</b><span className="text-xs text-muted">{p.ask}</span></span></a>; })}</div></section>)}
      <section className="mb-7"><h2 className="mb-3 text-base font-extrabold tracking-tight">Competitors</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{COMP.map(([n, t, h]) => <a key={h} href={h} className="lens-tile lift"><span className="lens-ico"><Trophy aria-hidden className="size-4.5" /></span><span><b className="block">{n}</b><span className="text-xs text-muted">{t}</span></span></a>)}</div></section>
    </>
  );
}

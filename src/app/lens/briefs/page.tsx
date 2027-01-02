import { requireLens, read } from '@/modules/lens/context';
import { flat, link } from '@/modules/lens/metrics';
import { AWARENESS, nice } from '@/modules/lens/rules';
import { FORMATS } from '@/modules/lens/playbook';
import type { Plan } from '@/modules/lens/briefs';
import { Flash, Status } from '@/components/growth/ui';
import { Nothing, short, Tabs, Title } from '@/components/lens/ui';
import { Media } from '@/components/lens/client';

export const metadata = { title: 'Creative briefs' };
const formatName = (k: string | null) => (k ? FORMATS[k]?.label ?? nice(k) : 'Format not set');
const TABS: [string, string, string[]][] = [['open', 'To write and approve', ['draft', 'in_review', 'rejected']], ['making', 'In production', ['approved', 'in_production']], ['done', 'Finished', ['done']]];
export default async function Briefs({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  const rows = await read(st, (tx) => tx<{ id: string; code: string; title: string; status: string; angle: string | null; awareness_stage: string | null; format: string | null; created_at: Date; plan: Plan | null; hooks: string[]; tasks: number; ready: number; img: string | null; video: string | null; brand: string | null }[]>`select b.id, b.code, b.title, b.status, b.angle, b.awareness_stage, b.format, b.created_at, b.body->'plan' as plan, b.hooks,
      (select count(*)::int from growth.production_tasks t where t.brief_id = b.id) as tasks, (select count(*)::int from growth.production_tasks t where t.brief_id = b.id and t.stage in ('approved', 'ready_to_test', 'live', 'analyzed')) as ready,
      case when a.format = 'video' then a.thumb_url else coalesce(a.media_url, a.thumb_url) end as img, case when a.format = 'video' then a.media_url end as video, c.name as brand
    from growth.briefs b left join lens.competitor_ads a on a.id::text = b.body->'plan'->>'inspiration' and a.brand_id = b.brand_id left join lens.competitors c on c.id = a.competitor_id where b.brand_id = ${st.brand.id} order by b.created_at desc limit 300`);
  const tab = TABS.find(([k]) => k === sp.tab) ?? TABS[0]!, list = rows.filter((r) => tab[2].includes(r.status));
  return (
    <>
      <Title eyebrow="Create" title="Creative briefs" actions={st.caps.operate && <a className="lens-pill lens-pill-on" href="/lens/briefs/new">Write a brief</a>}>Everything a creator or editor needs for one idea: who it is for, hooks, script, scenes and how many ads to make.</Title>
      <Flash sp={sp} />
      <Tabs current={tab[0]} items={TABS.map(([key, l, s]) => ({ key, label: `${l} ${rows.filter((r) => s.includes(r.status)).length}`, href: link('/lens/briefs', {}, { tab: key }) }))} />
      {list.length ? <div className="grid gap-3">{list.map((b) => <a key={b.id} href={`/lens/briefs/${b.id}`} className="lens-tile lift !items-center max-sm:flex-wrap">{b.brand ? <Media img={b.img} video={b.video} alt={`Inspired by ${b.brand}`} className="h-20 w-16 shrink-0 rounded-xl" /> : <span aria-hidden className="lens-noimg grid h-20 w-16 shrink-0 place-items-center rounded-xl text-xs font-extrabold">{b.code.replace(/^BR-?0*/, '#')}</span>}
        <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><b className="text-[15px]">{b.title}</b><Status s={b.status} /></span><span className="mt-0.5 line-clamp-1 text-sm">{b.hooks[0] ?? 'No hook written yet'}</span><span className="mt-1.5 flex flex-wrap gap-1.5">{[formatName(b.format), b.angle && nice(b.angle), b.awareness_stage && (AWARENESS[b.awareness_stage as keyof typeof AWARENESS] ?? nice(b.awareness_stage)), b.brand && `Inspired by ${b.brand}`].filter(Boolean).map((x) => <span key={String(x)} className="lens-tag">{x}</span>)}</span></span>
        <span className="flex shrink-0 gap-5 text-center text-[11px] text-muted"><span><b className="block text-lg leading-tight text-ink">{b.plan?.count ?? (b.tasks || '—')}</b>ads to make</span><span><b className="block text-lg leading-tight text-ink">{b.tasks ? `${b.ready}/${b.tasks}` : '—'}</b>finished</span><span><b className="block text-lg leading-tight text-ink">{b.plan?.due ? short(b.plan.due).slice(0, -3) : '—'}</b>due</span></span></a>)}</div> : <Nothing title={tab[0] === 'open' ? 'No brief is waiting' : 'Nothing here yet'}>{tab[0] === 'open' && <><a className="font-semibold text-electric" href="/lens/briefs/new">Write one</a>, or open a competitor ad and press Create same for us.</>}</Nothing>}
    </>
  );
}

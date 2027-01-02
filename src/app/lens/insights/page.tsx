import { ArrowRight, Lightbulb, Scissors, TrendingUp, Wrench } from 'lucide-react';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds, groupOwn, ownAds } from '@/modules/lens/queries';
import { advise, ideas, type Advice } from '@/modules/lens/insights';
import { addTotals, emptyTotals } from '@/modules/lens/rules';
import { flat } from '@/modules/lens/metrics';
import { periodFrom } from '@/modules/growth/page-data';
import { formatMinor } from '@/modules/profit/money';
import { Flash, Help } from '@/components/growth/ui';
import { Media } from '@/components/lens/client';
import { NoOwn } from '@/components/lens/own-toolbar';
import { mediaOf, Nothing, ownMedia, Panel, PeriodMenu, PrintHead, short, Title, Toolbar } from '@/components/lens/ui';

export const metadata = { title: 'What to do next' };
export default async function Insights({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), period = periodFrom(sp.p || sp.from ? sp : { p: '30' }, st.today), money = (v: number) => (st.hide ? '•••' : formatMinor(Math.round(v / 100) * 100, st.cur).replace(/\.00$/, ''));
  const { own, ads } = await read(st, async (tx) => ({ own: await ownAds(tx, st.brand.id, period.from, period.to), ads: await competitorAds(tx, st.brand.id, st.lens.winner_days) }));
  const groups = groupOwn(own, 'creative', st.lens.min_impressions), total = own.reduce((t, a) => addTotals(t, a.totals), emptyTotals()), a = advise(groups, total, st.targets, money), next = ideas(groups, own, ads, st.targets, st.today);
  const list = (items: Advice[], none: string, brief?: boolean) => items.length ? <ul className="grid gap-2.5">{items.slice(0, 8).map(({ g, why, todo }) => <li key={g.key} className="lens-row !flex-nowrap !items-start"><Media {...ownMedia(g)} className="size-16 shrink-0 rounded-xl" /><div className="min-w-0 flex-1"><a href={`/lens/creatives/${g.lead.id}`} className="line-clamp-1 font-bold hover:underline">{g.label}</a><p className="mt-0.5 text-sm">{why}</p><p className="mt-0.5 text-xs text-muted">{todo}</p>{brief && <a className="mt-1.5 inline-flex items-center gap-1 text-xs font-bold text-electric" href={`/lens/briefs/new?angle=${g.lead.angle}`}>Brief new versions <ArrowRight aria-hidden className="size-3" /></a>}</div></li>)}</ul> : <p className="text-sm text-muted">{none}</p>;
  const Head = ({ i: I, children }: { i: typeof TrendingUp; children: React.ReactNode }) => <span className="flex items-center gap-2.5"><span className="lens-ico !size-8 !rounded-lg"><I aria-hidden className="size-4" /></span>{children}</span>;
  return (
    <>
      <PrintHead project={st.brand.name} period={`${short(period.from)} to ${short(period.to)}`} />
      <Title eyebrow="Start" title="What to do next" actions={<Toolbar><PeriodMenu path="/lens/insights" sp={sp} current={period.key} /></Toolbar>}>Which creatives deserve more budget, which to stop, and what to make next. {short(period.from)} to {short(period.to)}.</Title>
      <Flash sp={sp} />
      {!own.length ? <Nothing title="No results to judge in these dates"><NoOwn /></Nothing> : <>
        {!a.bench.fromTarget && <p className="lens-panel mb-5 !py-3 text-sm">No target is set, so your ads are judged against your own average. {st.caps.configure && <a className="font-semibold text-electric" href="/lens/settings">Set a target cost per purchase or ROAS</a>}</p>}
        <div className="grid gap-5 xl:grid-cols-2">
          <Panel title={<Head i={TrendingUp}>Give more budget</Head>} className="!mb-0">{list(a.scale, 'No creative has at least three purchases at a good enough cost yet.', true)}</Panel>
          <Panel title={<Head i={Scissors}>Stop or replace</Head>} className="!mb-0">{list(a.cut, 'Nothing has wasted enough money to stop it.')}</Panel>
        </div>
        <div className="mt-5"><Panel title={<Head i={Wrench}>One part to fix</Head>} note="The idea works in one place and breaks in another.">{list(a.fix, 'No creative shows a clear weak spot with enough data.')}</Panel></div></>}
      <Panel title={<Head i={Lightbulb}>Make these next</Head>} note="From your own results and from messages competitors keep paying for. Each opens a brief you can edit.">{next.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{next.map((x) => <article key={x.title} className="lens-tile">{x.example && <a href={`/lens/ads/${x.example.id}`} className="shrink-0"><Media {...mediaOf(x.example)} alt={`Example from ${x.example.competitor}`} className="h-28 w-20 rounded-xl" /></a>}<div className="min-w-0"><h3 className="font-bold leading-snug">{x.title}</h3><p className="mt-1 text-xs text-muted">{x.why}</p><a className="lens-pill mt-3" href={`/lens/briefs/new?${new URLSearchParams({ angle: x.angle, awareness: x.awareness, format: x.format, ...(x.example ? { ad: x.example.id } : {}) })}`}>Write the brief</a></div></article>)}</div> : <p className="text-sm text-muted">Follow a few competitors and ideas appear here.</p>}</Panel>
      <Help><p>Judged: creatives with at least {money(st.targets.minSpend)} spend, {a.judged} in these dates. More budget needs three purchases or more and a result that meets your target. Stop means twice the allowed cost per purchase, or spend worth two purchases without one.</p><p>These are rules, not promises. Meta&apos;s figures can miss orders, so compare with your real orders before a large change. Nothing here changes your ads.</p></Help>
    </>
  );
}

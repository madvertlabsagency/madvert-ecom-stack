import { notFound } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { breakdown, competitorAds, competitors, concepts, filterAds, movement, SORTS, type CompAd } from '@/modules/lens/queries';
import { cohorts, median, nice } from '@/modules/lens/rules';
import { flat, link, type Sp } from '@/modules/lens/metrics';
import { Table, Td, Th } from '@/components/ui';
import { compFilters } from '@/components/lens/comp-filters';
import { Media } from '@/components/lens/client';
import { RefreshButton, RefreshNote, refreshState } from '@/components/lens/refresh';
import { Flash } from '@/components/growth/ui';
import { AdCard, Bars, ChoiceMenu, FilterMenu, Grid, Kpi, mediaOf, Nothing, Panel, ReportActions, short, Tabs, TierBadge, Title, Toolbar } from '@/components/lens/ui';

export const metadata = { title: 'Brand' };
const TABS = [['ads', 'Ads'], ['concepts', 'Messages'], ['timeline', 'Test timeline'], ['breakdown', 'What they use']] as const;
export default async function Brand({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[]>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens(), path = `/lens/competitors/${id}`, W = st.lens.winner_days;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { c, all, fresh } = await read(st, async (tx) => ({ fresh: await refreshState(tx, st.brand.id), c: (await competitors(tx, st.brand.id)).find((x) => x.id === id), all: await competitorAds(tx, st.brand.id, W, id, { q: sp.q }) }));
  if (!c) notFound();
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : 'ads', rows = filterAds(all, sp), mv = movement(all), first = all.map((a) => a.launched_on).sort()[0];
  return (
    <>
      <Title eyebrow={c.kind === 'inspiration' ? 'Inspiration brand' : 'Competitor'} title={c.name} actions={<><RefreshButton s={fresh} can={st.caps.operate && c.status !== 'paused'} path={path} id={id} /><ReportActions path={path} sp={sp} /></>}>{all.length ? <>{all.length} ads collected, launched from {short(first!)}. {c.data_through && <>The source last checked this brand on {short(c.data_through)}.</>}</> : 'Its ads appear after the next collection.'}</Title>
      <Flash sp={sp} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5"><Kpi label="Running when last seen" value={mv.running.length} href={link(path, {}, { status: 'active' })} /><Kpi label="Launched, latest 7 days" value={mv.launched.length} href={link(path, {}, { sort: 'newest' })} /><Kpi label={`Ran ${W} days or longer`} value={all.filter((a) => a.days >= W).length} href={link(path, {}, { tier: 'winner' })} /><Kpi label="Median life in days" value={median(all.map((a) => a.days)) ?? '—'} /><Kpi label="Different messages" value={new Set(all.map((a) => a.concept)).size} href={link(path, {}, { tab: 'concepts' })} /></div>
      <Tabs current={tab} items={TABS.map(([key, label]) => ({ key, label, href: link(path, sp, { tab: key, page: undefined }) }))} />
      <Toolbar><FilterMenu path={path} sp={sp} filters={compFilters(all, false)} search="Words or product" />{tab === 'ads' || tab === 'timeline' ? <ChoiceMenu path={path} sp={sp} param="sort" label="Sort by" icon="sort" options={SORTS} current={sp.sort && sp.sort in SORTS ? sp.sort : 'signal'} /> : null}<span className="ml-auto self-center text-xs font-semibold text-muted">{rows.length} ads</span></Toolbar>
      {!rows.length ? <Nothing title="No ads to show">{all.length ? 'Remove a filter to see more.' : null}</Nothing>
        : tab === 'ads' ? <><Grid>{rows.slice(0, 60).map((a) => <AdCard key={a.id} ad={a} showBrand={false} />)}</Grid>{rows.length > 60 && <p className="mt-5 text-center"><a className="lens-pill" href={link('/lens/discover', { ...sp, tab: undefined, brand: id })}>See all {rows.length} ads</a></p>}</>
        : tab === 'concepts' ? <Messages ads={rows} path={path} sp={sp} /> : tab === 'timeline' ? <Timeline ads={rows.slice(0, 40)} today={c.data_through ?? st.today} total={rows.length} /> : <Breakdown ads={rows} w={W} today={c.data_through ?? st.today} />}
    </>
  );
}
function Messages({ ads, path, sp }: { ads: CompAd[]; path: string; sp: Sp }) {
  return <Panel title="Repeated messages" note="Ads that open with the same words count as one message. Launching it again and again is a sign that the brand believes in it."><div className="grid gap-3">{concepts(ads).slice(0, 40).map((c) => <a key={c.key} href={link(path, sp, { tab: 'ads', concept: c.key })} className="lens-row lift"><Media {...mediaOf(c.sample)} alt={c.sample.headline ?? 'Ad'} className="size-16 shrink-0 rounded-xl" /><span className="min-w-0 flex-1"><span className="line-clamp-2 text-sm font-bold">{c.sample.excerpt ?? c.sample.headline}</span><span className="text-xs text-muted">{short(c.first)} to {short(c.last)} launches. {nice(c.sample.angle)}, {c.formats.join(' and ')}.</span></span><span className="flex shrink-0 gap-4 text-center max-sm:w-full max-sm:justify-between">{[['Ads', c.ads], ['Running', c.active], ['Longest', `${c.longest}d`]].map(([l, v]) => <span key={l}><b className="block text-lg leading-tight">{v}</b><span className="text-[10px] text-muted">{l}</span></span>)}</span></a>)}</div></Panel>;
}
function Timeline({ ads, today, total }: { ads: CompAd[]; today: string; total: number }) {
  const day = 86_400_000, t0 = Math.min(...ads.map((a) => Date.parse(a.launched_on))), t1 = Math.max(Date.parse(today), ...ads.map((a) => Date.parse(a.paused_on ?? a.last_seen_on))) + day, pos = (t: number) => ((t - t0) / (t1 - t0)) * 100;
  const ticks: number[] = []; const d = new Date(t0); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
  for (; d.getTime() < t1; d.setUTCMonth(d.getUTCMonth() + 1)) ticks.push(d.getTime());
  const step = Math.ceil(ticks.length / 8);
  return <Panel title="When each ad was tested" note={`The bar starts on the launch day and ends on the day the ad stopped or was last seen. ${total > ads.length ? `The first ${ads.length} of ${total} ads in this order.` : ''}`}><div className="overflow-x-auto"><div className="min-w-[44rem]"><div className="relative ml-60 h-6 text-[10px] font-semibold text-muted">{ticks.filter((_, i) => i % step === 0).map((t) => <span key={t} className="absolute whitespace-nowrap" style={{ left: `${Math.min(pos(t), 94)}%` }}>{new Date(t).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })}</span>)}</div>
    {ads.map((a) => { const s = Date.parse(a.launched_on), e = Date.parse(a.paused_on ?? a.last_seen_on) + day; return <a key={a.id} href={`/lens/ads/${a.id}`} className="lens-gantt" title={`${short(a.launched_on)} to ${short(a.paused_on ?? a.last_seen_on)}, ${a.days} days`}><span className="flex w-60 shrink-0 items-center gap-2 pr-3"><Media {...mediaOf(a)} alt="" className="size-8 shrink-0 rounded-lg" /><span className="truncate text-xs font-semibold">{a.headline ?? a.excerpt ?? 'No text'}</span></span><span className="relative h-6 flex-1">{ticks.map((t) => <i key={t} className="lens-tick" style={{ left: `${pos(t)}%` }} />)}<span className={`lens-bar-t is-${a.tier}`} style={{ left: `${pos(s)}%`, width: `${Math.max(pos(e) - pos(s), 0.6)}%` }} /><span className="absolute top-1 whitespace-nowrap text-[10px] font-bold" style={pos(e) > 88 ? { right: `${100 - pos(s) + 0.8}%` } : { left: `${pos(e) + 0.8}%` }}>{a.days}d{a.status === 'active' ? ', running' : ''}</span></span></a>; })}</div></div>
    <p className="mt-4 flex flex-wrap gap-2">{(['winner', 'promising', 'testing', 'stopped_early'] as const).map((t) => <TierBadge key={t} tier={t} />)}</p></Panel>;
}
function Breakdown({ ads, w, today }: { ads: CompAd[]; w: number; today: string }) {
  const part = (title: string, key: Parameters<typeof breakdown>[1]) => <Panel title={title} className="!mb-0"><Bars rows={breakdown(ads, key, w).slice(0, 8).map((b) => ({ label: nice(b.value), value: b.ads, text: `${b.ads} ads, ${b.lasted} lasted, median ${b.medianDays}d` }))} /></Panel>;
  return <><Panel title="Launches by month" note={`How many ads were launched and how many reached ${w} days. Ads that are still too young are counted apart.`}><Table><thead><tr><Th>Month</Th><Th className="text-right">Launched</Th><Th className="text-right">Lasted {w}+ days</Th><Th className="text-right">Still running</Th><Th className="text-right">Too young to judge</Th></tr></thead><tbody>{cohorts(ads, w, today).map((c) => <tr key={c.month}><Td className="font-semibold">{new Date(`${c.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</Td><Td className="text-right">{c.launched}</Td><Td className="text-right">{c.lasted}</Td><Td className="text-right">{c.running}</Td><Td className="text-right">{c.tooYoung}</Td></tr>)}</tbody></Table></Panel>
    <div className="grid gap-5 lg:grid-cols-2">{part('Products', 'product')}{part('Angles', 'angle')}{part('Hooks', 'hook')}{part('Offers', 'offer')}{part('Looks', 'style')}{part('Awareness level', 'awareness')}{part('Buttons', 'cta')}{part('Languages', 'language')}</div></>;
}

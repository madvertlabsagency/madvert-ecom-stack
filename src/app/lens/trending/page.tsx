import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { movers, styleName, topAds, watch, words, type Mover } from '@/modules/lens/trends';
import { flat, link } from '@/modules/lens/metrics';
import { nice } from '@/modules/lens/rules';
import { addDaysIso } from '@/modules/growth/metrics';
import { AdCard, ChoiceMenu, Grid, mediaOf, Nothing, Panel, short, Tabs, Title, Toolbar } from '@/components/lens/ui';
import { Media } from '@/components/lens/client';

export const metadata = { title: 'Trending' };
const DAYS = { '30': 'Last 30 days', '60': 'Last 60 days', '120': 'Last 120 days' };
export default async function Trending({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/trending', days = sp.days && sp.days in DAYS ? Number(sp.days) : 60;
  const all = await read(st, (tx) => competitorAds(tx, st.brand.id, st.lens.winner_days)), scoped = all.filter((a) => !sp.scope || a.kind === sp.scope), industries = [...new Set(scoped.map((a) => a.industry).filter((x): x is string => !!x))].sort(), ads = scoped.filter((a) => !sp.industry || a.industry === sp.industry);
  const fresh = ads.filter((a) => a.launched_on >= addDaysIso(a.through, -days) || (a.status === 'active' && a.rank !== null)), top = topAds(fresh, 15, 3), brands = watch(ads, days), styles = movers(ads, (a) => [a.style], styleName, days), hooks = movers(ads, (a) => [a.hook], nice, days), angles = movers(ads, (a) => (a.angle === 'other' ? [] : [a.angle]), nice, days);
  const kw = movers(ads, words, (k) => k, days).rows.filter((w) => w.now >= 3 && new Set(ads.filter((a) => words(a).includes(w.key)).map((a) => a.competitor_id)).size >= 2).slice(0, 24);
  const sc = (k?: string) => link(path, sp, { scope: k, industry: undefined });
  const rise = (m: Mover) => (m.change === null || m.before === 0 ? 'New' : Math.abs(m.change) < 0.01 ? 'Steady' : `${m.change > 0 ? 'Up' : 'Down'} ${Math.round(Math.abs(m.change) * 100)} points`);
  const list = (rows: Mover[], param: string) => <ul className="grid gap-2">{rows.slice(0, 6).map((m) => <li key={m.key}><a href={link('/lens/discover', { [param]: m.key, sort: 'newest', scope: sp.scope, industry: sp.industry })} className="lens-row lift"><Media {...mediaOf(m.example)} alt="" className="size-11 shrink-0 rounded-xl" /><span className="min-w-0 flex-1"><b className="block truncate">{m.label}</b><span className="text-xs text-muted">{m.now} new ads, {Math.round(m.share * 100)}% of launches</span></span><span className={`lens-tag ${m.change !== null && m.change >= 0.01 ? '!text-emerald-700 dark:!text-emerald-300' : ''}`}>{rise(m)}</span></a></li>)}</ul>;
  return (
    <>
      <Title eyebrow="Discover" title="Trending">What the brands you collect are launching and keeping alive.</Title>
      <Tabs current={sp.scope ?? 'all'} items={[{ key: 'all', label: 'Everyone', href: sc() }, { key: 'competitor', label: 'Your competitors', href: sc('competitor') }, ...(all.some((a) => a.kind === 'inspiration') ? [{ key: 'inspiration', label: 'Other brands', href: sc('inspiration') }] : [])]} />
      <Toolbar><ChoiceMenu path={path} sp={sp} param="industry" label="Industry" options={{ '': 'All', ...Object.fromEntries(industries.map((i) => [i, i])) }} current={sp.industry ?? ''} /><ChoiceMenu path={path} sp={sp} param="days" label="Launched in" options={DAYS} current={String(days)} /><span className="ml-auto self-center text-xs font-semibold text-muted">{fresh.length} ads from {brands.length} brands</span></Toolbar>
      {!top.length ? <Nothing title="Nothing collected here yet"><a className="font-semibold text-electric" href="/lens/competitors/add">Choose brands to follow</a></Nothing> : <>
        <Panel title="Top ads right now" note="Strongest public signals: how long they ran, whether they still run, and how often the message came back." action={<a className="lens-pill" href={link('/lens/discover', { scope: sp.scope, industry: sp.industry })}>See all ads</a>}><Grid>{top.map((a) => <AdCard key={a.id} ad={a} />)}</Grid></Panel>
        <Panel title="Brands to watch" note={`Most new ads in the last ${days} days of data.`}><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{brands.slice(0, 9).map((b) => <a key={b.id} href={`/lens/competitors/${b.id}`} className="lens-tile lift !flex-col"><span className="flex items-baseline justify-between gap-3"><b className="truncate">{b.name}</b><span className="shrink-0 text-xs text-muted">{b.industry ?? ''}</span></span><span className="grid grid-cols-3 gap-2">{b.best.map((a) => <Media key={a.id} {...mediaOf(a)} alt={a.headline ?? 'Ad'} className="aspect-[4/5] rounded-xl" />)}</span><span className="text-xs text-muted"><b className="text-ink">{b.launched} launched</b>, {b.running} running, {b.lasted} long-running. Data up to {short(b.through)}.</span></a>)}</div></Panel>
        <div className="grid gap-5 lg:grid-cols-3"><Panel title="Popular visual formats" note={`Share of launches against the ${days} days before.`}>{list(styles.rows, 'style')}</Panel><Panel title="Hooks" note="How the text opens.">{list(hooks.rows, 'hook')}</Panel><Panel title="Messages" note="What the ads talk about.">{list(angles.rows, 'angle')}</Panel></div>
        {kw.length > 0 && <Panel title="Words that repeat" note="Used in the text of at least three new ads by two or more brands. Press one to see the ads."><p className="flex flex-wrap gap-2">{kw.map((w) => <a key={w.key} className="lens-pill" href={link('/lens/discover', { q: w.key, sort: 'newest' })}>{w.label} <span className="text-muted">{w.now}</span></a>)}</p></Panel>}</>}
    </>
  );
}

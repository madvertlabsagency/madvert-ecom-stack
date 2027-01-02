import { ArrowRight } from 'lucide-react';
import { redirect } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { angleMap, competitorAds, competitors, filterAds, groupOwn, movement, ownAds } from '@/modules/lens/queries';
import { addTotals, emptyTotals, nice, ratios } from '@/modules/lens/rules';
import { metric, type MetricKey } from '@/modules/lens/metrics';
import { addDaysIso } from '@/modules/growth/metrics';
import { Flash } from '@/components/growth/ui';
import { AdCard, Bars, Grid, Kpi, Nothing, OwnCard, Panel, short, Val } from '@/components/lens/ui';

export const metadata = { title: 'Home' };
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams, st = await requireLens();
  if (st.caps.people && !st.lens.setup_done && !(await read(st, (tx) => tx`select 1 from lens.competitors where brand_id = ${st.brand.id} limit 1`)).length) redirect('/lens/setup');
  const from = addDaysIso(st.today, -29);
  const { ads, brands, own } = await read(st, async (tx) => ({ ads: await competitorAds(tx, st.brand.id, st.lens.winner_days, undefined, { scope: 'competitor' }), brands: (await competitors(tx, st.brand.id)).filter((b) => b.kind === 'competitor'), own: await ownAds(tx, st.brand.id, from, st.today) }));
  const mv = movement(ads), winners = filterAds(ads, { tier: 'winner', sort: 'signal' });
  const through = mv.running.map((a) => a.through).sort().at(-1);
  // The best of each brand in turn, each message once, from the last 12 months, so one busy brand does not fill the row.
  const seen = new Set<string>(), recent = winners.filter((a) => a.launched_on >= addDaysIso(st.today, -365) && !seen.has(a.competitor_id + a.concept) && seen.add(a.competitor_id + a.concept)), per = brands.map((b) => recent.filter((a) => a.competitor_id === b.id));
  const shown = Array.from({ length: 4 }, (_, i) => per.map((p) => p[i])).flat().filter((a) => a !== undefined).slice(0, 4);
  const t = own.reduce((x, a) => addTotals(x, a.totals), emptyTotals()), r = ratios(t), groups = groupOwn(own, 'creative', st.lens.min_impressions);
  const gaps = angleMap(ads, own, st.today).rows.filter((x) => !x.ours && x.angle !== 'other').map((x) => ({ label: nice(x.angle), value: x.cells.reduce((s, c) => s + c.ads, 0), href: `/lens/discover?angle=${x.angle}` })).sort((a, b) => b.value - a.value).slice(0, 6);
  return (
    <>
      <Flash sp={sp} />
      <section className="lens-hero mb-5">
        <p className="lens-eyebrow !text-white/80">Madvert Analytics</p>
        <h1 className="mt-2 max-w-3xl text-3xl font-extrabold leading-[1.08] tracking-tight sm:text-5xl">See which ads last. Then make a better one.</h1>
        <p className="mt-3 max-w-xl text-sm text-white/85">{ads.length.toLocaleString('en-US')} ads from {brands.filter((b) => b.ads).length} brands. {mv.running.length} were running when last seen, and {winners.length} ran for {st.lens.winner_days} days or longer.</p>
        <div className="mt-6 flex flex-wrap gap-2"><a className="lens-hero-btn is-solid" href="/lens/discover?tier=winner">See likely winners <ArrowRight className="size-4" /></a><a className="lens-hero-btn" href="/lens/insights">What to do next</a><a className="lens-hero-btn" href="/lens/briefs/new">Write a brief</a></div>
      </section>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="New competitor ads, latest 7 days" value={mv.launched.length} sub={through ? `Data up to ${short(through)}` : undefined} href="/lens/discover?sort=newest" />
        <Kpi label="Competitor ads stopped, latest 7 days" value={mv.stopped.length} sub="Most tests end quickly" href="/lens/discover?status=inactive&sort=newest" />
        {(['spend', 'hook'] as MetricKey[]).map((k) => <Kpi key={k} label={`Your ${metric(k).label.toLowerCase()}, last 30 days`} value={<Val k={k} v={own.length ? metric(k).get(t, r) : null} cur={st.cur} hide={st.hide} />} sub={own.length ? `${own.length} ads had results` : 'No results collected yet'} href="/lens/creatives" />)}
      </div>
      {winners.length > 0 ? <Panel title="Likely winners" note={`They ran for at least ${st.lens.winner_days} days. Competitor sales are not public, so a long run is a signal, not proof of profit.`} action={<a className="lens-pill" href="/lens/discover?tier=winner">See all {winners.length}</a>}><Grid>{shown.map((a) => <AdCard key={a.id} ad={a} />)}</Grid></Panel>
        : <Nothing title="No likely winners yet">{ads.length ? 'No collected ad has reached the winner mark.' : <><a className="font-semibold text-electric" href="/lens/competitors/add">Add a competitor</a> and its ads appear after the next collection.</>}</Nothing>}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Brands you follow" action={<a className="lens-pill" href="/lens/competitors">All brands</a>}>{brands.length ? <Bars rows={brands.map((b) => { const run = mv.running.filter((a) => a.competitor_id === b.id).length; return { label: b.name, value: b.ads, text: `${b.ads} ads, ${run} running`, href: `/lens/competitors/${b.id}` }; })} /> : <p className="text-sm text-muted">No brands yet.</p>}</Panel>
        <Panel title="Messages they use and you do not" note="Ads from the last 90 days or still running." action={<a className="lens-pill" href="/lens/gaps">Open gaps</a>}>{gaps.length ? <Bars rows={gaps} suffix=" ads" /> : <p className="text-sm text-muted">Nothing to compare yet.</p>}</Panel>
      </div>
      {groups.length > 0 && <Panel title="Your top creatives" note="By spend, last 30 days." action={<a className="lens-pill" href="/lens/creatives">Open report</a>}><Grid>{groups.slice(0, 4).map((g) => <OwnCard key={g.key} g={g} all={groups} metrics={['spend', 'ctr', 'hook']} cur={st.cur} hide={st.hide} href={`/lens/creatives/${g.lead.id}`} />)}</Grid></Panel>}
    </>
  );
}

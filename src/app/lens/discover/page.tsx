import { requireLens, read } from '@/modules/lens/context';
import { competitorAds, filterAds, SORTS } from '@/modules/lens/queries';
import { flat, link } from '@/modules/lens/metrics';
import { Flash, Help } from '@/components/growth/ui';
import { compFilters } from '@/components/lens/comp-filters';
import { AdCard, ChoiceMenu, FilterMenu, Grid, Nothing, ReportActions, Tabs, Title, Toolbar } from '@/components/lens/ui';

export const metadata = { title: 'Discover ads' };
const PAGE = 40;
export default async function Discover({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/discover';
  const ads = await read(st, (tx) => competitorAds(tx, st.brand.id, st.lens.winner_days, undefined, { q: sp.q })), rows = filterAds(ads, sp), page = Math.max(1, Math.min(Number(sp.page) || 1, Math.ceil(rows.length / PAGE) || 1));
  const tab = sp.tier ?? 'all', n = (t: string) => ads.filter((a) => a.tier === t).length;
  return (
    <>
      <Title eyebrow="Discover" title="Discover ads" actions={<ReportActions path={path} sp={sp} exportKind="competitors" />}>Every collected competitor ad, with the day it started, the day it stopped and how long it lasted.</Title>
      <Flash sp={sp} />
      <Tabs current={tab} items={[{ key: 'all', label: `All ${ads.length}`, href: link(path, sp, { tier: undefined, page: undefined }) }, { key: 'winner', label: `Likely winners ${n('winner')}`, href: link(path, sp, { tier: 'winner', page: undefined }) }, { key: 'promising', label: `Promising ${n('promising')}`, href: link(path, sp, { tier: 'promising', page: undefined }) }, { key: 'testing', label: `Being tested ${n('testing')}`, href: link(path, sp, { tier: 'testing', page: undefined }) }, { key: 'stopped_early', label: `Stopped early ${n('stopped_early')}`, href: link(path, sp, { tier: 'stopped_early', page: undefined }) }]} />
      <Toolbar><FilterMenu path={path} sp={sp} filters={compFilters(ads)} search="Words in the ad or its script" /><ChoiceMenu path={path} sp={sp} param="sort" label="Sort by" icon="sort" options={SORTS} current={sp.sort && sp.sort in SORTS ? sp.sort : 'signal'} /><span className="ml-auto self-center text-xs font-semibold text-muted">{rows.length} ads</span></Toolbar>
      {rows.length ? <Grid>{rows.slice((page - 1) * PAGE, page * PAGE).map((a) => <AdCard key={a.id} ad={a} />)}</Grid> : <Nothing title={ads.length ? 'No ad matches these filters' : 'No competitor ads collected yet'}>{ads.length ? <a className="font-semibold text-electric" href={path}>Clear the filters</a> : <a className="font-semibold text-electric" href="/lens/competitors/add">Add a competitor</a>}</Nothing>}
      {rows.length > PAGE && <div className="mt-6 flex items-center justify-center gap-3 text-sm">{page > 1 && <a className="lens-pill" href={link(path, sp, { page: String(page - 1) })}>Previous</a>}<span>Page {page} of {Math.ceil(rows.length / PAGE)}</span>{page * PAGE < rows.length && <a className="lens-pill" href={link(path, sp, { page: String(page + 1) })}>Next</a>}</div>}
      <div className="mt-6"><Signal days={st.lens.winner_days} /></div>
    </>
  );
}
const Signal = ({ days }: { days: number }) => <Help><p>Spend, sales and ROAS of other advertisers are not public. This app never guesses them.</p><p>The score uses public facts: up to 60 points for how long the ad ran (full at {days} days), 15 if it is still running, up to 15 for its impression rank among the brand’s running ads, and up to 10 when the same message was launched again.</p><p>A likely winner ran for {days} days or longer. Brands rarely keep paying for an ad that loses money, but it can happen.</p></Help>;

import { requireLens, read } from '@/modules/lens/context';
import { competitorAds, competitors } from '@/modules/lens/queries';
import { median } from '@/modules/lens/rules';
import { flat, link } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { ConfirmButton } from '@/components/admin/client';
import { Nothing, short, Tabs, Title } from '@/components/lens/ui';
import { Media, Menu } from '@/components/lens/client';
import { RefreshButton, RefreshNote, refreshState } from '@/components/lens/refresh';
import { pauseCompetitorAction, setKindAction, unfollowAction } from '../actions';

export const metadata = { title: 'Brands' };
export default async function Brands({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), kind = sp.kind === 'inspiration' ? 'inspiration' : 'competitor';
  const { list, ads, fresh } = await read(st, async (tx) => ({ fresh: await refreshState(tx, st.brand.id), list: await competitors(tx, st.brand.id), ads: await competitorAds(tx, st.brand.id, st.lens.winner_days) })), rows = list.filter((c) => c.kind === kind), opt = 'block w-full rounded-lg px-3 py-2 text-left text-[13px] font-medium hover:bg-canvas';
  return (
    <>
      <Title eyebrow="Competitors" title="Brands" actions={st.caps.operate && <><RefreshButton s={fresh} can path="/lens/competitors" /><a href="/lens/competitors/add" className="lens-pill lens-pill-on">Add brands</a></>}>Open a brand to see its ads, repeated messages and test dates.</Title>
      <Flash sp={sp} />
      <RefreshNote s={fresh} tz={st.brand.timezone} />
      <Tabs current={kind} items={[{ key: 'competitor', label: `Competitors ${list.filter((c) => c.kind === 'competitor').length}`, href: '/lens/competitors' }, { key: 'inspiration', label: `Inspiration ${list.filter((c) => c.kind === 'inspiration').length}`, href: link('/lens/competitors', {}, { kind: 'inspiration' }) }]} />
      {rows.length ? <div className="mb-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{rows.map((c) => { const mine = ads.filter((a) => a.competitor_id === c.id); return (
        <article key={c.id} className="lens-panel !overflow-visible"><div className="flex items-start gap-2"><a href={`/lens/competitors/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3"><Media img={c.logo_url} alt={c.name} className="size-12 shrink-0 rounded-2xl" /><span className="min-w-0"><span className="block truncate text-lg font-extrabold">{c.name}</span><span className="text-xs text-muted">{[c.industry, c.followers ? `${c.followers.toLocaleString('en-US')} followers` : c.domain].filter(Boolean).join(', ') || 'Details come with the first collection'}</span></span></a>
          {st.caps.operate && <Menu label="Edit" align="right"><form action={pauseCompetitorAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="paused" value={c.status === 'paused' ? '0' : '1'} /><button className={opt}>{c.status === 'paused' ? 'Resume collecting' : 'Pause collecting'}</button></form><form action={setKindAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="kind" value={kind === 'competitor' ? 'inspiration' : 'competitor'} /><button className={opt}>{kind === 'competitor' ? 'Move to inspiration' : 'Make it a competitor'}</button></form><form action={unfollowAction}><input type="hidden" name="id" value={c.id} /><ConfirmButton message="Yes, remove the brand, its ads and board entries" className={`${opt} text-red-700 dark:text-red-300`}>Remove brand</ConfirmButton></form></Menu>}</div>
          <dl className="my-4 grid grid-cols-4 gap-2 text-center">{[['Ads', mine.length], ['Running', mine.filter((a) => a.status === 'active').length], ['Lasted', mine.filter((a) => a.tier === 'winner').length], ['Median days', median(mine.map((a) => a.days)) ?? '—']].map(([l, v]) => <div key={l}><dd className="text-xl font-extrabold">{v}</dd><dt className="text-[10px] font-semibold text-muted">{l}</dt></div>)}</dl>
          <p className="text-[11px] text-muted">{c.status === 'requested' ? 'Waiting for its first collection' : c.status === 'paused' ? 'Collection paused' : `Data up to ${c.data_through ? short(c.data_through) : 'no date'}`}</p></article>); })}</div> : <Nothing title={kind === 'competitor' ? 'No competitors yet' : 'No inspiration brands yet'}><a className="font-semibold text-electric" href="/lens/competitors/add">Choose brands from the list</a></Nothing>}
    </>
  );
}

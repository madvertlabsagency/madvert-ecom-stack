import { requireLens, read } from '@/modules/lens/context';
import { competitorAds, competitors } from '@/modules/lens/queries';
import { median } from '@/modules/lens/rules';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label } from '@/components/ui';
import { Nothing, Panel, short, Title } from '@/components/lens/ui';
import { Media } from '@/components/lens/client';
import { pauseCompetitorAction, requestCompetitorAction } from '../actions';

export const metadata = { title: 'Brands' };
export default async function Brands({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  const { list, ads } = await read(st, async (tx) => ({ list: await competitors(tx, st.brand.id), ads: await competitorAds(tx, st.brand.id, st.lens.winner_days) }));
  return (
    <>
      <Title eyebrow="Competitors" title="Brands" actions={<a href="#add" className="lens-pill lens-pill-on">Add a brand</a>}>Open a brand to see its ads, repeated messages and test dates.</Title>
      <Flash sp={sp} />
      {list.length ? <div className="mb-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">{list.map((c) => { const mine = ads.filter((a) => a.competitor_id === c.id); return (
        <article key={c.id} className="lens-panel lift"><a href={`/lens/competitors/${c.id}`} className="flex items-center gap-3"><Media img={c.logo_url} alt={c.name} className="size-12 shrink-0 rounded-2xl" /><span className="min-w-0"><span className="block truncate text-lg font-extrabold">{c.name}</span><span className="text-xs text-muted">{c.followers ? `${c.followers.toLocaleString('en-US')} followers` : c.domain ?? 'Details come with the first collection'}</span></span></a>
          <dl className="my-4 grid grid-cols-4 gap-2 text-center">{[['Ads', mine.length], ['Running', mine.filter((a) => a.status === 'active').length], ['Lasted', mine.filter((a) => a.tier === 'winner').length], ['Median days', median(mine.map((a) => a.days)) ?? '—']].map(([l, v]) => <div key={l}><dd className="text-xl font-extrabold">{v}</dd><dt className="text-[10px] font-semibold text-muted">{l}</dt></div>)}</dl>
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted"><span>{c.status === 'requested' ? 'Waiting for its first collection' : c.status === 'paused' ? 'Collection paused' : `Data up to ${c.data_through ? short(c.data_through) : 'no date'}`}</span><form action={pauseCompetitorAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="paused" value={c.status === 'paused' ? '0' : '1'} /><button className="lens-pill">{c.status === 'paused' ? 'Resume' : 'Pause'}</button></form></div></article>); })}</div> : <Nothing title="No brands yet">Add the first brand below.</Nothing>}
      <div id="add"><Panel title="Add a brand" note="Type the name as it appears on Facebook. The website helps to find the right page. Its ads arrive with the next collection."><form action={requestCompetitorAction} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"><Label>Brand name<Input name="name" required maxLength={120} /></Label><Label>Website<Input name="domain" placeholder="brand.com" /></Label><Button disabled={!st.caps.operate}>Add brand</Button></form></Panel></div>
    </>
  );
}

import { requireLens, read } from '@/modules/lens/context';
import { flat, link } from '@/modules/lens/metrics';
import { compact } from '@/modules/lens/creators';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label } from '@/components/ui';
import { Media } from '@/components/lens/client';
import { ChoiceMenu, Keep, Nothing, Panel, Title, Toolbar } from '@/components/lens/ui';
import { followAction, requestCompetitorAction } from '../../actions';

export const metadata = { title: 'Add brands' };
export default async function AddBrands({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/competitors/add', q = sp.q?.trim() ? `%${sp.q.trim().replace(/[\\%_]/g, '\\$&')}%` : null, ind = sp.industry || null;
  const d = await read(st, async (tx) => ({ industries: (await tx`select distinct industry from lens.directory where industry is not null order by 1`).map((r) => r.industry as string),
    rows: await tx`select d.*, (select c.kind from lens.competitors c where c.brand_id = ${st.brand.id} and (c.page_id = d.page_id or c.motion_id = d.motion_id or lower(c.name) = lower(d.name)) limit 1) as followed from lens.directory d
      where (${q}::text is null or d.name ilike ${q} or d.domain ilike ${q}) and (${ind}::text is null or d.industry = ${ind}) order by coalesce(d.active_ads, 0) desc, d.followers desc nulls last limit 120` }));
  return (
    <>
      <Title eyebrow="Competitors" title="Add brands">Tick the brands you want to follow. Competitors feed your gaps and ideas. Inspiration brands only show up in Discover and Trending.</Title>
      <Flash sp={sp} />
      <Toolbar><form className="lens-search !flex-none"><Keep sp={sp} drop={['q']} /><label className="sr-only" htmlFor="brand-q">Search brands</label><input id="brand-q" name="q" defaultValue={sp.q} placeholder="Search a brand or website" /></form><ChoiceMenu path={path} sp={sp} param="industry" label="Industry" options={{ '': 'All', ...Object.fromEntries(d.industries.map((i) => [i, i])) }} current={sp.industry ?? ''} />{(q || ind) && <a className="lens-pill" href={link(path, {})}>Clear</a>}</Toolbar>
      {d.rows.length ? <form action={followAction}><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{d.rows.map((b) => <label key={b.id} className="lens-tile cursor-pointer !items-center has-checked:outline-2 has-checked:outline-electric has-disabled:cursor-default has-disabled:opacity-60"><input type="checkbox" name="id" value={b.id} disabled={!!b.followed || !st.caps.operate} className="size-4 shrink-0" /><Media img={b.logo_url} alt="" className="size-11 shrink-0 rounded-xl" /><span className="min-w-0"><b className="block truncate">{b.name}</b><span className="block truncate text-xs text-muted">{[b.industry, b.active_ads !== null && `${b.active_ads} running ads`, b.followers && `${compact(b.followers)} followers`].filter(Boolean).join(', ')}</span>{b.followed && <span className="text-[11px] font-bold text-electric">Already on your list</span>}</span></label>)}</div>
        <div className="sticky bottom-3 z-10 mt-4 flex flex-wrap justify-center gap-2"><Button name="kind" value="competitor" disabled={!st.caps.operate}>Follow as competitors</Button><Button name="kind" value="inspiration" variant="outline" className="bg-surface" disabled={!st.caps.operate}>Follow for inspiration</Button></div></form> : <Nothing title="No brand in the list fits">Add it by name below.</Nothing>}
      <div className="mt-6" id="add"><Panel title="Not in the list?" note="Type the name as it appears on Facebook. The website helps to find the right page. Its ads arrive with the next daily collection."><form action={requestCompetitorAction} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"><Label>Brand name<Input name="name" required maxLength={120} /></Label><Label>Website<Input name="domain" placeholder="brand.com" /></Label><Button disabled={!st.caps.operate}>Add brand</Button></form></Panel></div>
    </>
  );
}

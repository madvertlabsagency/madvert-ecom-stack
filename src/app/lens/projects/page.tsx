import { redirect } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { CURRENCIES } from '@/modules/lens/team';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { BrandMark } from '@/components/erp/logos';
import { Button, Input, Label, Select } from '@/components/ui';
import { Panel, Title } from '@/components/lens/ui';
import { projectAction, switchProjectAction } from '../actions';

export const metadata = { title: 'Projects' };
const ZONES = ['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney'];
export default async function Projects({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  if (!st.caps.admin) redirect('/lens');
  const rows = await read(st, (tx) => tx<{ id: string; name: string; brands: number; briefs: number; people: number; accounts: number }[]>`select b.id, b.name, (select count(*)::int from lens.competitors c where c.brand_id = b.id) as brands, (select count(*)::int from growth.briefs x where x.brand_id = b.id) as briefs, (select count(*)::int from lens.members m where m.brand_id = b.id) as people, (select count(*)::int from growth.ad_accounts a where a.brand_id = b.id and a.status in ('connected', 'csv')) as accounts from core.brands b where lens.can(b.id, 'admin') order by b.name`);
  return (
    <>
      <Title eyebrow="Setup" title="Projects">One project for each company. Ads, competitors, briefs and people of one project are never visible in another.</Title>
      <Flash sp={sp} />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_24rem]">
        <div className="grid gap-3 md:grid-cols-2">{rows.map((p) => <article key={p.id} className="lens-card p-4"><div className="flex items-center gap-3"><BrandMark name={p.name} /><h2 className="min-w-0 flex-1 truncate font-extrabold">{p.name}</h2>{p.id === st.brand.id ? <span className="lens-tag">Open now</span> : <form action={switchProjectAction}><input type="hidden" name="brand" value={p.id} /><Button size="sm" variant="outline">Open</Button></form>}</div><dl className="mt-4 grid grid-cols-4 gap-2 text-center">{[['Brands', p.brands], ['Briefs', p.briefs], ['People added', p.people], ['Ad accounts', p.accounts]].map(([l, v]) => <div key={l}><dd className="text-lg font-extrabold">{v}</dd><dt className="text-[10px] font-semibold text-muted">{l}</dt></div>)}</dl></article>)}</div>
        <Panel title="New project"><form action={projectAction} className="grid gap-3.5"><Label>Company name<Input name="name" required maxLength={120} /></Label><Label>Currency<Select name="currency">{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</Select></Label><Label>Time zone<Select name="timezone">{ZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</Select></Label><Button>Create project</Button></form><p className="mt-3 text-xs text-muted">After this, choose its competitors, connect its ad account, and invite the client under Team.</p></Panel>
      </div>
    </>
  );
}

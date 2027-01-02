import { redirect } from 'next/navigation';
import { asSystem } from '@/core/db';
import { requireLens, read } from '@/modules/lens/context';
import { CURRENCIES } from '@/modules/lens/team';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { BrandMark } from '@/components/erp/logos';
import { Button } from '@/components/ui';
import { NewClient } from '@/components/lens/agency';
import { Kpi, Panel, Title } from '@/components/lens/ui';
import { switchProjectAction } from '../actions';

export const metadata = { title: 'Agency view' };
const ZONES = ['Asia/Karachi', 'Asia/Dubai', 'Asia/Riyadh', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney'];
interface Row { id: string; name: string; timezone: string; brands: number; running: number; accounts: number; used: number; most: number | null; setup: boolean; owners: string[] | null; people: number; last: Date | null }
export default async function Agency({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  if (!st.caps.admin) redirect('/lens');
  const ids = (await read(st, async (tx) => tx`select id from core.brands where lens.can(id, 'admin')`)).map((r) => r.id as string);
  const rows = await asSystem((tx) => tx<Row[]>`select b.id, b.name, b.timezone, (select count(*)::int from lens.competitors c where c.brand_id = b.id) as brands, (select count(*)::int from lens.competitor_ads a where a.brand_id = b.id and a.status = 'active') as running,
      (select count(*)::int from growth.ad_accounts a where a.brand_id = b.id and a.status in ('connected', 'csv')) as accounts, s.monthly_credits as most, s.setup_done_at is not null as setup,
      coalesce((select sum(r.credits) from lens.refreshes r where r.brand_id = b.id and r.created_at >= date_trunc('month', now() at time zone b.timezone) at time zone b.timezone), 0)::int as used,
      (select array_agg(u.email::text order by u.email) from lens.members m join auth.users u on u.id = m.user_id where m.brand_id = b.id and m.level = 'owner') as owners,
      (select count(*)::int from lens.members m where m.brand_id = b.id) as people, (select max(u.last_sign_in_at) from lens.members m join auth.users u on u.id = m.user_id where m.brand_id = b.id) as last
    from core.brands b left join lens.settings s on s.brand_id = b.id where b.id = any(${ids}) order by b.name`);
  const state = (r: Row) => (!r.people ? 'No login yet' : !r.last ? 'Has not signed in yet' : !r.setup ? 'Setup started' : 'Ready');
  return (
    <>
      <Title eyebrow="Agency view" title="Clients">Each client signs in with their own email and sees only their own company.</Title>
      <Flash sp={sp} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Companies" value={rows.length} /><Kpi label="Client logins" value={rows.reduce((n, r) => n + r.people, 0)} /><Kpi label="Competitors followed" value={rows.reduce((n, r) => n + r.brands, 0)} /><Kpi label="Ad credits used this month" value={rows.reduce((n, r) => n + r.used, 0)} href="/lens/agency/credits" /></div>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_24rem]">
        <div className="grid gap-4 md:grid-cols-2">{rows.map((r) => <article key={r.id} className="lens-card p-5"><div className="flex items-center gap-3"><BrandMark name={r.name} /><div className="min-w-0 flex-1"><h2 className="truncate text-lg font-extrabold">{r.name}</h2><p className="truncate text-xs text-muted">{r.owners?.join(', ') ?? 'No company owner yet'}</p></div><span className="lens-tag">{state(r)}</span></div>
          <dl className="my-4 grid grid-cols-4 gap-2 text-center">{[['Competitors', r.brands], ['Running ads', r.running], ['Ad accounts', r.accounts], ['Credits used', r.most === null ? r.used : `${r.used}/${r.most}`]].map(([l, v]) => <div key={l}><dd className="text-lg font-extrabold">{v}</dd><dt className="text-[10.5px] text-muted">{l}</dt></div>)}</dl>
          {r.last && <p className="mb-3 text-[11px] text-muted">Last sign-in {r.last.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: st.brand.timezone })}</p>}
          <div className="flex flex-wrap gap-2"><form action={switchProjectAction}><input type="hidden" name="brand" value={r.id} /><Button size="sm" aria-label={`Open ${r.name}`}>Open account</Button></form><a className="lens-pill" href={`/lens/agency/${r.id}`} aria-label={`Logins and limits of ${r.name}`}>Logins and limits</a></div></article>)}</div>
        <Panel title="Add a client" note="Their account starts empty, with a short setup they can do themselves."><NewClient currencies={CURRENCIES} zones={ZONES} /></Panel>
      </div>
    </>
  );
}

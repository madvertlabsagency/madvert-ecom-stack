import { notFound, redirect } from 'next/navigation';
import { asSystem } from '@/core/db';
import { requireLens, read } from '@/modules/lens/context';
import { creditsOf } from '@/modules/lens/refresh';
import { LEVELS, type Level } from '@/modules/lens/team';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { ConfirmButton } from '@/components/admin/client';
import { Button, Input, Label } from '@/components/ui';
import { NewLogin, NewPassword } from '@/components/lens/agency';
import { Panel, Title } from '@/components/lens/ui';
import { companyAction, creditsAction, removeLoginAction, switchProjectAction } from '../../actions';

export const metadata = { title: 'Client' };
export default async function Client({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens();
  if (!st.caps.admin) redirect('/lens');
  if (!/^[0-9a-f-]{36}$/.test(id) || !(await read(st, async (tx) => tx`select 1 from core.brands where id = ${id} and lens.can(id, 'admin')`)).length) notFound();
  const d = await asSystem(async (tx) => ({ b: (await tx`select name, storefront_url from core.brands where id = ${id}`)[0]!, purse: await creditsOf(tx, id),
    people: await tx<{ user_id: string; email: string; level: Level; see_money: boolean; last_sign_in_at: Date | null }[]>`select m.user_id, u.email::text, m.level, m.see_money, u.last_sign_in_at from lens.members m join auth.users u on u.id = m.user_id where m.brand_id = ${id} order by (m.level <> 'owner'), u.email` }));
  const name = d.b.name as string, brand = <input type="hidden" name="brand" value={id} />;
  return (
    <>
      <Title eyebrow="Agency view" title={name} actions={<><a className="lens-pill" href="/lens/agency">All clients</a><form action={switchProjectAction}>{brand}<button className="lens-pill lens-pill-on">Open account</button></form></>}>Who can sign in, and how many ad credits this client may use.</Title>
      <Flash sp={sp} />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_24rem]">
        <div><Panel title="Logins">{d.people.length ? <ul className="grid gap-2.5">{d.people.map((p) => <li key={p.user_id} className="lens-row"><span className="min-w-0 flex-1"><b className="block truncate">{p.email}</b><span className="text-xs text-muted">{LEVELS[p.level][0]}{p.see_money ? '' : ', money hidden'}. {p.last_sign_in_at ? `Last sign-in ${p.last_sign_in_at.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: st.brand.timezone })}` : 'Has not signed in yet'}</span></span>
          <form action={removeLoginAction}>{brand}<input type="hidden" name="userId" value={p.user_id} /><ConfirmButton message="Yes, remove" className="text-xs font-semibold text-red-700 hover:underline dark:text-red-300">Remove</ConfirmButton></form><NewPassword brand={id} company={name} userId={p.user_id} email={p.email} /></li>)}</ul> : <p className="text-sm text-muted">Nobody can sign in to this company yet, except your agency.</p>}</Panel>
          <div className="grid gap-5 lg:grid-cols-2"><Panel title="Company"><form action={companyAction} className="grid gap-3">{brand}<Label>Company name<Input name="name" required maxLength={120} defaultValue={name} /></Label><Label>Website<Input name="website" defaultValue={(d.b.storefront_url as string | null) ?? ''} placeholder="brand.com" /></Label><Button>Save company</Button></form></Panel>
            <Panel title="Ad credits" note={`${d.purse.used} used this month. One credit brings about 10 competitor ads.`}><form action={creditsAction} className="grid gap-3">{brand}<Label>Credits a month<Input name="monthly" inputMode="numeric" defaultValue={d.purse.most ?? ''} placeholder="No limit" /></Label><Label>Most credits for one competitor in a collection<Input name="perBrand" type="number" min={1} max={40} required defaultValue={d.purse.perBrand} /></Label><Button>Save limit</Button></form></Panel></div></div>
        <Panel title="Add a login"><NewLogin brand={id} company={name} roles={Object.entries(LEVELS).reverse().map(([k, [n]]) => [k, n])} /></Panel>
      </div>
    </>
  );
}

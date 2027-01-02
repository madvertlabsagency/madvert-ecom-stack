import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { asSystem } from '@/core/db';
import { LEVELS, type Level } from '@/modules/lens/team';
import { flat } from '@/modules/lens/metrics';
import { nice } from '@/modules/lens/rules';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Select } from '@/components/ui';
import { ConfirmButton } from '@/components/admin/client';
import { CopyText } from '@/components/lens/client';
import { Panel, Title } from '@/components/lens/ui';
import { inviteAction, memberAction, removeMemberAction, revokeInviteAction } from '../actions';

export const metadata = { title: 'Team' };
export default async function Team({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  if (!st.caps.people) redirect('/lens');
  const roles = Object.entries(LEVELS).filter(([k]) => st.caps.admin || k !== 'owner');
  const mine = (await read(st, (tx) => tx`select id, name from core.brands where lens.can(id, 'people') or id = ${st.brand.id} order by name`.then((r) => r as unknown as { id: string; name: string }[]))) as { id: string; name: string }[];
  const d = await asSystem(async (tx) => ({ members: await tx<{ user_id: string; email: string; level: Level; see_money: boolean }[]>`select m.user_id, p.email, m.level, m.see_money from lens.members m join core.profiles p on p.id = m.user_id where m.brand_id = ${st.brand.id} order by p.email`,
    invites: await tx<{ id: string; email: string; level: Level; expires_at: Date }[]>`select id, email, level, expires_at from lens.invites where ${st.brand.id} = any(brand_ids) and accepted_at is null and revoked_at is null and expires_at > now() order by created_at desc` }));
  const token = sp.ok ? (await cookies()).get('lens_new_invite')?.value : undefined, h = await headers(), host = h.get('host') ?? '', url = token ? `${/^(localhost|127\.)/.test(host) ? 'http' : 'https'}://${host}/join#${token}` : null;
  return (
    <>
      <Title eyebrow="Setup" title={`Team of ${st.brand.name}`}>People you add here see only this app, and only what you give them.</Title>
      <Flash sp={sp} />
      {url && <Panel title="Invite link" note="Send it yourself, for example on WhatsApp. It works once, for 7 days, and only for that email."><div className="flex flex-wrap items-center gap-3"><code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-surface p-3 text-xs">{url}</code><CopyText value={url} label="Copy link" /></div></Panel>}
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_24rem]">
        <div><Panel title="People in this company">{d.members.length ? <ul className="grid gap-2.5">{d.members.map((m) => <li key={m.user_id} className="lens-row"><b className="min-w-0 flex-1 basis-48 truncate">{m.email}</b>{m.level === 'owner' && !st.caps.admin ? <span className="lens-tag">{LEVELS.owner[0]}</span> : <><form action={memberAction} className="flex flex-wrap items-center gap-2"><input type="hidden" name="userId" value={m.user_id} /><select name="level" defaultValue={m.level} aria-label={`Role of ${m.email}`} className="lens-select !w-36">{roles.map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select><label className="flex items-center gap-1.5 text-xs font-semibold"><input type="checkbox" name="money" value="1" defaultChecked={m.see_money} />Sees money</label><Button size="sm" variant="outline">Save</Button></form><form action={removeMemberAction}><input type="hidden" name="userId" value={m.user_id} /><ConfirmButton message="Yes, remove" className="text-xs font-semibold text-red-700 hover:underline dark:text-red-300">Remove</ConfirmButton></form></>}</li>)}</ul> : <p className="text-sm text-muted">Nobody was added yet. The agency always has access.</p>}</Panel>
          {d.invites.length > 0 && <Panel title="Waiting to join"><ul className="grid gap-2">{d.invites.map((i) => <li key={i.id} className="lens-row"><span className="min-w-0 flex-1"><b className="block truncate">{i.email}</b><span className="text-xs text-muted">{LEVELS[i.level][0]}, until {i.expires_at.toLocaleDateString('en-GB', { dateStyle: 'medium' })}</span></span><form action={revokeInviteAction}><input type="hidden" name="id" value={i.id} /><Button size="sm" variant="outline">Cancel</Button></form></li>)}</ul></Panel>}
          <Panel title="What each role can do"><dl className="grid gap-3 text-sm">{Object.entries(LEVELS).map(([k, [l, t]]) => <div key={k}><dt className="font-bold">{l}</dt><dd className="text-muted">{t}</dd></div>)}<div><dt className="font-bold">Sees money</dt><dd className="text-muted">Without it, spend, ROAS and costs are hidden and results cannot be exported.</dd></div></dl></Panel></div>
        <Panel title="Invite a person"><form action={inviteAction} className="grid gap-3.5"><Label>Email<Input name="email" type="email" required /></Label><Label>Name<Input name="name" maxLength={120} /></Label><Label>Role<Select name="level" defaultValue="creator">{roles.map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Select></Label><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" name="money" value="1" />Can see spend, ROAS and costs</label>{mine.length === 1 ? <input type="hidden" name="project" value={mine[0]!.id} /> : <fieldset><legend className="mb-1.5 text-xs font-semibold">Companies</legend><div className="grid gap-1.5">{mine.map((b) => <label key={b.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="project" value={b.id} defaultChecked={b.id === st.brand.id} />{nice(b.name)}</label>)}</div></fieldset>}<Button>Create invite link</Button></form></Panel>
      </div>
    </>
  );
}

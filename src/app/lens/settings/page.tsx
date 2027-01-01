import { cookies } from 'next/headers';
import { requireLens, read } from '@/modules/lens/context';
import { flat } from '@/modules/lens/metrics';
import { Flash, Status } from '@/components/growth/ui';
import { Button, Input, Label, Table, Td, Th } from '@/components/ui';
import { Panel, Title } from '@/components/lens/ui';
import { createKeyAction, revokeKeyAction, settingsAction } from '../actions';

export const metadata = { title: 'Sources and settings' };
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), admin = st.caps.configure;
  const when = (d: Date | null) => d?.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: st.brand.timezone }) ?? 'Never';
  const d = await read(st, async (tx) => ({ accounts: await tx`select name, provider, status from growth.ad_accounts where brand_id = ${st.brand.id} order by created_at`, runs: await tx`select source, kind, subject, status, rows, message, created_at from lens.runs where brand_id = ${st.brand.id} order by created_at desc limit 15`,
    keys: admin ? await tx`select id, label, last_used_at, revoked_at from lens.ingest_keys where brand_id = ${st.brand.id} order by created_at desc` : [] }));
  const fresh = admin && sp.ok ? (await cookies()).get('lens_new_key')?.value : undefined;
  return (
    <>
      <Title eyebrow="Setup" title="Sources and settings">Where the numbers come from, and the marks used to judge ads.</Title>
      <Flash sp={sp} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Your Meta ads" note="Results are stored by Madvert Growth. A direct Meta connection refreshes them every 30 minutes." action={<a className="lens-pill lens-pill-on" href="/marketing/integrations">Connect Meta</a>}>{d.accounts.length ? <ul className="grid gap-2">{d.accounts.map((a) => <li key={a.name} className="lens-row"><b className="min-w-0 flex-1 truncate">{a.name}</b>{a.status === 'csv' ? <span className="lens-tag">Filled by a collector</span> : <Status s={a.status} />}</li>)}</ul> : <p className="text-sm text-muted">No ad account yet.</p>}</Panel>
        <Panel title="Competitor ads" note="They come from public ads in the Meta Ad Library through a collector. Meta’s own API does not offer commercial ads shown only in Pakistan."><p className="text-sm">A new brand stays on the waiting list until a collector sends its ads. Nothing on this site logs in to or scrapes Facebook.</p></Panel>
      </div>
      <Panel title="Marks"><form action={settingsAction} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"><Label>Days a competitor ad must run to be a likely winner<Input name="winnerDays" type="number" min={7} max={365} defaultValue={st.lens.winner_days} required /></Label><Label>Impressions one of your ads needs before it gets a score<Input name="minImpressions" type="number" min={0} defaultValue={st.lens.min_impressions} required /></Label><Button disabled={!admin}>Save</Button></form><p className="mt-3 text-xs text-muted">The spend and targets used in Launch analysis are in <a className="font-semibold text-electric" href="/marketing/settings">Madvert Growth settings</a>.</p></Panel>
      <Panel title="Recent collections">{d.runs.length ? <div className="-mx-5"><Table><thead><tr><Th>When</Th><Th>What</Th><Th>From</Th><Th className="text-right">Rows</Th><Th>Note</Th></tr></thead><tbody>{d.runs.map((r, i) => <tr key={i}><Td className="whitespace-nowrap">{when(r.created_at)}</Td><Td>{r.subject}</Td><Td>{r.source}</Td><Td className="text-right">{r.rows}</Td><Td>{r.message ?? (r.status === 'ok' ? 'Saved' : 'Failed')}</Td></tr>)}</tbody></Table></div> : <p className="text-sm text-muted">Nothing collected yet.</p>}</Panel>
      {admin && <Panel title="Collector keys" note="A key lets a collector add ad data to this brand. It cannot read results, and it cannot change anything else.">{fresh && <p className="mb-4 rounded-xl border border-line p-3 text-sm">Copy this key now: <code className="break-all font-mono text-xs">{fresh}</code></p>}<ul className="mb-4 grid gap-2">{d.keys.map((k) => <li key={k.id} className="lens-row"><span className="min-w-0 flex-1"><b className="block truncate">{k.label}</b><span className="text-xs text-muted">Last used: {when(k.last_used_at)}</span></span>{k.revoked_at ? <span className="text-xs text-muted">Revoked</span> : <form action={revokeKeyAction}><input type="hidden" name="id" value={k.id} /><Button variant="outline" size="sm">Revoke</Button></form>}</li>)}</ul><form action={createKeyAction} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]"><Label>Name of the new key<Input name="label" required maxLength={120} /></Label><Button variant="outline">Create key</Button></form></Panel>}
    </>
  );
}

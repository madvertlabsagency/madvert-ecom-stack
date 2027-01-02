import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Table, Td, Th } from '@/components/ui';
import { Panel, Title } from '@/components/lens/ui';
import { sourceStatus } from '@/modules/lens/refresh';
import { createKeyAction, removeSourceAction, revokeKeyAction, saveSourceAction, settingsAction, targetsAction } from '../actions';

export const metadata = { title: 'Settings' };
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), admin = st.caps.configure;
  if (!admin) redirect('/lens');
  const when = (d: Date | null) => d?.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: st.brand.timezone }) ?? 'Never';
  const d = await read(st, async (tx) => ({ runs: await tx`select source, kind, subject, status, rows, message, created_at from lens.runs where brand_id = ${st.brand.id} order by created_at desc limit 15`, source: await sourceStatus(tx, st.brand.id),
    keys: admin ? await tx`select id, label, last_used_at, revoked_at from lens.ingest_keys where brand_id = ${st.brand.id} order by created_at desc` : [] }));
  const fresh = admin && sp.ok ? (await cookies()).get('lens_new_key')?.value : undefined;
  return (
    <>
      <Title eyebrow="Setup" title="Settings">The marks and targets used to judge ads, and the collector.</Title>
      <Flash sp={sp} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Targets" note="Used to call an ad a winner, and to say what to scale or stop."><form action={targetsAction} className="grid gap-3"><Label>Target cost per purchase ({st.cur})<Input name="cpa" inputMode="decimal" defaultValue={st.targets.targetCpa === null ? '' : st.targets.targetCpa / 100} placeholder="Empty means no target" /></Label><Label>Target ROAS<Input name="roas" inputMode="decimal" defaultValue={st.targets.targetRoas ?? ''} placeholder="2.5" /></Label><Label>Spend an ad needs before it is judged ({st.cur})<Input name="minSpend" inputMode="decimal" required defaultValue={st.targets.minSpend / 100} /></Label><Button>Save targets</Button></form></Panel>
        <Panel title="Marks"><form action={settingsAction} className="grid gap-3"><Label>Days a competitor ad must run to be a likely winner<Input name="winnerDays" type="number" min={7} max={365} defaultValue={st.lens.winner_days} required /></Label><Label>Impressions one of your ads needs before it gets a score<Input name="minImpressions" type="number" min={0} defaultValue={st.lens.min_impressions} required /></Label><Button>Save marks</Button></form></Panel>
      </div>
      <Panel title="Get new ads" note="Competitor ads are public ads from the Meta Ad Library, read by the data service ScrapeCreators. Nothing is collected by itself: it starts only when somebody presses Get new ads, and uses prepaid credits of that service.">
        {d.source !== 'none' && <div className="lens-row mb-4"><span className="min-w-0 flex-1"><b className="block">ScrapeCreators</b><span className="text-xs text-muted">{d.source === 'works' ? 'Connected' : 'The key was refused. Save a new one below.'}</span></span>{st.caps.admin && <form action={removeSourceAction}><Button variant="outline" size="sm">Disconnect</Button></form>}</div>}
        {st.caps.admin ? <form action={saveSourceAction} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]"><Label>API key<Input name="key" type="password" required autoComplete="off" /></Label><Button variant={d.source === 'none' ? undefined : 'outline'}>{d.source === 'none' ? 'Connect' : 'Replace key'}</Button></form> : d.source === 'none' && <p className="text-sm text-muted">An owner of the project can connect it.</p>}</Panel>
      <Panel title="Recent collections">{d.runs.length ? <div className="-mx-5"><Table><thead><tr><Th>When</Th><Th>What</Th><Th>From</Th><Th className="text-right">Rows</Th><Th>Note</Th></tr></thead><tbody>{d.runs.map((r, i) => <tr key={i}><Td className="whitespace-nowrap">{when(r.created_at)}</Td><Td>{r.subject}</Td><Td>{r.source}</Td><Td className="text-right">{r.rows}</Td><Td>{r.message ?? (r.status === 'ok' ? 'Saved' : 'Failed')}</Td></tr>)}</tbody></Table></div> : <p className="text-sm text-muted">Nothing collected yet.</p>}</Panel>
      {admin && <Panel title="Collector keys" note="A key lets a collector add ad data to this brand. It cannot read results, and it cannot change anything else.">{fresh && <p className="mb-4 rounded-xl border border-line p-3 text-sm">Copy this key now: <code className="break-all font-mono text-xs">{fresh}</code></p>}<ul className="mb-4 grid gap-2">{d.keys.map((k) => <li key={k.id} className="lens-row"><span className="min-w-0 flex-1"><b className="block truncate">{k.label}</b><span className="text-xs text-muted">Last used: {when(k.last_used_at)}</span></span>{k.revoked_at ? <span className="text-xs text-muted">Revoked</span> : <form action={revokeKeyAction}><input type="hidden" name="id" value={k.id} /><Button variant="outline" size="sm">Revoke</Button></form>}</li>)}</ul><form action={createKeyAction} className="grid items-end gap-3 sm:grid-cols-[1fr_auto]"><Label>Name of the new key<Input name="label" required maxLength={120} /></Label><Button variant="outline">Create key</Button></form></Panel>}
    </>
  );
}

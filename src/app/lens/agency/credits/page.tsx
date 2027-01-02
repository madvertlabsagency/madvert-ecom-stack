import { redirect } from 'next/navigation';
import { asSystem } from '@/core/db';
import { requireLens, read } from '@/modules/lens/context';
import { scrapeCreators, SourceError } from '@/modules/lens/adlib';
import { creditsOf, savedKey, sourceStatus } from '@/modules/lens/refresh';
import { flat } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Table, Td, Th } from '@/components/ui';
import { Kpi, Panel, Title } from '@/components/lens/ui';
import { removeSourceAction, saveSourceAction } from '../../actions';

export const metadata = { title: 'Ad credits' };
export default async function Credits({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens();
  if (!st.caps.admin) redirect('/lens');
  const brands = await read(st, async (tx) => tx<{ id: string; name: string }[]>`select id, name from core.brands where lens.can(id, 'admin') order by name`);
  const d = await asSystem(async (tx) => { const rows = []; for (const b of brands) rows.push({ ...b, ...(await creditsOf(tx, b.id)) }); return { rows, source: await sourceStatus(tx, st.brand.id), key: await savedKey(tx, st.brand.id) }; });
  let left: number | null = null, problem = '';
  if (d.key) try { left = await scrapeCreators(d.key.key).balance(); } catch (e) { problem = e instanceof SourceError ? e.message : 'The ad service did not answer.'; }
  return (
    <>
      <Title eyebrow="Agency view" title="Ad credits">Competitor ads are read from the Meta Ad Library by the data service ScrapeCreators, with your agency&apos;s prepaid credits.</Title>
      <Flash sp={sp} />
      {d.key && <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4"><Kpi label="Credits left now" value={left === null ? 'Unknown' : left.toLocaleString('en-US')} sub={problem || undefined} /><Kpi label="Used this month" value={d.rows.reduce((n, r) => n + r.used, 0)} /></div>}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[1fr_24rem]">
        <div className="min-w-0"><Panel title="Use by client"><div className="-mx-5"><Table><thead><tr><Th>Client</Th><Th className="text-right">Used this month</Th><Th className="text-right">Monthly limit</Th><Th className="text-right">Most for one competitor</Th><Th className="text-right">Limit</Th></tr></thead><tbody>{d.rows.map((r) => <tr key={r.id}><Td>{r.name}</Td><Td className="text-right">{r.used}</Td><Td className="text-right">{r.most ?? 'No limit'}</Td><Td className="text-right">{r.perBrand}</Td><Td className="text-right"><a className="font-semibold text-electric" href={`/lens/agency/${r.id}`} aria-label={`Change the limit of ${r.name}`}>Change</a></Td></tr>)}</tbody></Table></div></Panel></div>
        <div className="min-w-0"><Panel title="ScrapeCreators" note="One credit brings about 10 ads. Nothing is collected until somebody presses Get new ads.">{d.source !== 'none' && <div className="lens-row mb-4"><span className="min-w-0 flex-1"><b className="block">{d.source === 'works' ? 'Connected' : 'Key refused'}</b><span className="text-xs text-muted">{d.source === 'works' ? 'Serves all your clients' : 'Save a new one below.'}</span></span><form action={removeSourceAction}><Button variant="outline" size="sm">Disconnect</Button></form></div>}
          <form action={saveSourceAction} className="grid gap-3"><Label>API key<Input name="key" type="password" required autoComplete="off" /></Label><Button variant={d.source === 'none' ? undefined : 'outline'}>{d.source === 'none' ? 'Connect' : 'Replace key'}</Button></form></Panel></div>
      </div>
    </>
  );
}

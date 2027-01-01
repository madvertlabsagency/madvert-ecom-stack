import { requireLens, read } from '@/modules/lens/context';
import { ownSeries, seriesOf } from '@/modules/lens/queries';
import { flat, metric, METRICS, type MetricKey } from '@/modules/lens/metrics';
import { ratios } from '@/modules/lens/rules';
import { addDaysIso } from '@/modules/growth/metrics';
import { Delta, Flash } from '@/components/growth/ui';
import { Table, Td, Th } from '@/components/ui';
import { Lines } from '@/components/lens/charts';
import { NoOwn } from '@/components/lens/own-toolbar';
import { Nothing, Panel, PrintHead, ReportActions, short, Title, Val } from '@/components/lens/ui';

export const metadata = { title: 'Week over week trends' };
const SHOW: MetricKey[] = ['spend', 'roas', 'cpa', 'hook', 'hold', 'ctr', 'cvr', 'cpm'];
export default async function Weekly({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/reports/weekly';
  const dow = (new Date(`${st.today}T00:00:00Z`).getUTCDay() + 6) % 7, monday = addDaysIso(st.today, -dow), from = addDaysIso(monday, -77);
  const weeks = [...seriesOf(await read(st, (tx) => ownSeries(tx, st.brand.id, from, st.today, 'week')), null)].sort(([a], [b]) => a.localeCompare(b)), full = weeks.filter(([w]) => w < monday);
  const keys = SHOW.filter((k) => !(st.hide && (metric(k).kind === 'money' || k === 'roas')));
  return (
    <>
      <PrintHead project={st.brand.name} period={`${short(from)} to ${short(st.today)}`} />
      <Title eyebrow="Launches and trends" title="Week over week trends" actions={<ReportActions path={path} sp={sp} />}>The last 12 weeks, Monday to Sunday. The week that is still running is not in the lines.</Title>
      <Flash sp={sp} />
      {!weeks.length ? <Nothing title="No results in these weeks"><NoOwn /></Nothing> : <>
        {full.length > 1 && <div className="grid gap-5 lg:grid-cols-2">{keys.map((k) => { const pts = full.map(([at, t]) => ({ at, v: metric(k).get(t, ratios(t)) })), a = pts.at(-1)!.v, b = pts.at(-2)!.v; return <Panel key={k} className="!mb-0" title={METRICS[k].label} note={METRICS[k].help} action={<span className="text-right"><b className="block text-xl font-extrabold"><Val k={k} v={a} cur={st.cur} hide={st.hide} /></b>{a !== null && b ? <Delta v={a / b - 1} good={metric(k).good === 'down' ? 'down' : 'up'} /> : null}</span>}><Lines kind={metric(k).kind} cur={st.cur} height={190} series={[{ name: METRICS[k].label, points: pts }]} /></Panel>; })}</div>}
        <section className="lens-panel mt-5 !p-0"><Table><thead><tr><Th>Week from</Th>{SHOW.map((k) => <Th key={k} className="text-right">{METRICS[k].label}</Th>)}</tr></thead><tbody>{[...weeks].reverse().map(([w, t]) => <tr key={w}><Td className="whitespace-nowrap font-semibold">{short(w)}{w === monday && <span className="block text-[11px] font-normal text-muted">Still running</span>}</Td>{SHOW.map((k) => <Td key={k} className="text-right"><Val k={k} v={metric(k).get(t, ratios(t))} cur={st.cur} hide={st.hide} /></Td>)}</tr>)}</tbody></Table></section></>}
    </>
  );
}

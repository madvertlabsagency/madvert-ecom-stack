import { requireLens, read } from '@/modules/lens/context';
import { ownReport } from '@/modules/lens/own-report';
import type { GroupBy } from '@/modules/lens/queries';
import { flat, link, metric, METRICS, pickMetrics } from '@/modules/lens/metrics';
import { nice } from '@/modules/lens/rules';
import { periodFrom } from '@/modules/growth/page-data';
import { Flash } from '@/components/growth/ui';
import { Table, Td, Th } from '@/components/ui';
import { NoOwn, OwnToolbar } from '@/components/lens/own-toolbar';
import { Bars, heat, Nothing, Panel, ReportActions, Tabs, Title, Val } from '@/components/lens/ui';
import { formatMinor } from '@/modules/profit/money';

export const metadata = { title: 'Compare' };
const TABS: [GroupBy, string][] = [['angle', 'Angles'], ['hook', 'Hooks'], ['format', 'Formats'], ['offer', 'Offers'], ['landing', 'Landing pages'], ['headline', 'Headlines'], ['part1', 'Ad name parts']];
export default async function Compare({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/compare', period = periodFrom(sp, st.today), metrics = pickMetrics(sp.m);
  const rep = await read(st, (tx) => ownReport(tx, st.brand.id, sp, period, st.lens.min_impressions, { g: 'angle' })), rows = rep.groups, m = metric(rep.sort), secret = st.hide && (m.kind === 'money' || rep.sort === 'roas');
  const show = (k: string) => (['landing', 'headline', 'name', 'campaign'].includes(rep.g) || rep.g.startsWith('part') ? k : nice(k));
  const text = (v: number) => (m.kind === 'money' ? formatMinor(Math.round(v), st.cur) : m.kind === 'pct' ? `${(v * 100).toFixed(2)}%` : m.kind === 'ratio' ? v.toFixed(2) : Math.round(v).toLocaleString('en-US'));
  return (
    <>
      <Title eyebrow="Your ads" title="Compare" actions={<ReportActions path={path} sp={sp} exportKind="own" />}>Which message, hook or format earns its spend. Each group adds up all of its ads before any rate is worked out.</Title>
      <Flash sp={sp} />
      <Tabs current={rep.g.startsWith('part') ? 'part1' : rep.g} items={TABS.map(([key, label]) => ({ key, label, href: link(path, sp, { g: key }) }))} />
      <OwnToolbar path={path} sp={sp} period={period.key} rep={rep} metrics={metrics} />
      {!rows.length ? <Nothing title="No results to compare"><NoOwn /></Nothing> : <>
        {!secret && <Panel title={m.label} note={m.help}><Bars rows={rows.slice(0, 12).map((g) => { const v = m.get(g.totals, g.r); return { label: show(g.key), value: v ?? 0, text: v === null ? 'No data' : text(v) }; })} /></Panel>}
        <section className="lens-panel !p-0"><Table><thead><tr><Th>Group</Th><Th className="text-right">Ads</Th>{metrics.map((k) => <Th key={k} className="text-right">{METRICS[k].label}</Th>)}</tr></thead><tbody>{rows.map((g) => <tr key={g.key}><Td className="max-w-80 break-words font-semibold">{show(g.key)}</Td><Td className="text-right">{g.ads.length}</Td>{metrics.map((k) => { const v = metric(k).get(g.totals, g.r), h = heat(k, v, rows.map((x) => metric(k).get(x.totals, x.r))); return <Td key={k} className="text-right"><span className={h ? `lens-heat is-${h}` : ''}><Val k={k} v={v} cur={st.cur} hide={st.hide} /></span></Td>; })}</tr>)}</tbody></Table></section>
        {rep.g.startsWith('part') && <p className="mt-3 text-xs text-muted">Name parts work when ads are named with a fixed order, such as Concept | Hook | Format. Choose another part under Group by.</p>}</>}
    </>
  );
}

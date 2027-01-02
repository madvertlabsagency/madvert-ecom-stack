import { seriesOf, type OwnGroup } from '@/modules/lens/queries';
import { metric, METRICS, type MetricKey } from '@/modules/lens/metrics';
import { lengthLabel, nice, ratios } from '@/modules/lens/rules';
import type { ownSeries } from '@/modules/lens/queries';
import type { View } from '@/modules/lens/reports';
import { Delta } from '@/components/growth/ui';
import { Table, Td, Th } from '@/components/ui';
import { Lines } from './charts';
import { Media } from './client';
import { Grid, heat, OwnCard, ownMedia, Panel, Val } from './ui';

const RAW = ['creative', 'ad', 'name', 'campaign', 'ad_set', 'headline', 'copy', 'landing', 'part1', 'part2', 'part3', 'part4', 'persona', 'visual', 'theme'];
export const groupLabel = (g: string, k: string) => (g === 'length' ? lengthLabel(k) : g === 'landing' ? k.replace(/^https?:\/\/(www\.)?/, '') : RAW.includes(g) ? k : nice(k));
/** One report body for every page: cards, chart, line or table over the same rows. */
export function ReportBody({ rows, total, g, sort, metrics, view, cur, hide, series, badge }: { rows: OwnGroup[]; total: number; g: string; sort: MetricKey; metrics: MetricKey[]; view: View; cur: string; hide: boolean; series?: Awaited<ReturnType<typeof ownSeries>>; badge?: (g: OwnGroup) => React.ReactNode }) {
  const m = metric(sort), secret = hide && (m.kind === 'money' || sort === 'roas'), top = rows.slice(0, 12), vals = top.map((x) => m.get(x.totals, x.r) ?? 0), max = Math.max(...vals, 1e-9);
  const label = (x: OwnGroup) => (g === 'creative' || g === 'ad' ? x.label : groupLabel(g, x.key)), href = (x: OwnGroup) => `/lens/creatives/${x.lead.id}`, one = g === 'creative' || g === 'ad', note = <>{m.help}. {rows.length < total ? `${rows.length} of ${total} shown.` : ''}</>;
  const locked = <p className="text-sm text-muted">This figure needs the finance permission. Sort by another metric.</p>;
  return <>
    {view === 'cards' && <Grid>{rows.map((x) => <OwnCard key={x.key} g={{ ...x, label: label(x) }} all={rows} metrics={metrics} cur={cur} hide={hide} href={href(x)} badge={badge?.(x)} />)}</Grid>}
    {view === 'chart' && <Panel title={m.label} note={note}>{secret ? locked : <div className="lens-cols">{top.map((x, i) => <a key={x.key} href={href(x)} className="lens-col" title={label(x)}><span className="lens-col-val"><Val k={sort} v={m.get(x.totals, x.r)} cur={cur} hide={hide} /></span><span className="lens-col-track"><span style={{ height: `${Math.max((vals[i]! / max) * 100, vals[i] ? 2 : 0)}%` }} /></span><Media {...ownMedia(x)} className="aspect-square w-full rounded-xl" /><span className="line-clamp-2 text-[11px] font-semibold leading-tight">{label(x)}</span>{!one && <span className="text-[10.5px] text-muted">{x.ads.length} ad{x.ads.length === 1 ? '' : 's'}</span>}</a>)}</div>}</Panel>}
    {view === 'line' && series && <Panel title={`${m.label} over time`} note="The first five rows, by day. Press a name to hide or show it.">{secret ? locked : <Lines kind={m.kind} cur={cur} series={rows.slice(0, 5).map((x) => ({ name: label(x), points: [...seriesOf(series, new Set(x.ads.map((a) => a.id)))].map(([at, t]) => ({ at, v: m.get(t, ratios(t)) })) }))} />}</Panel>}
    {view !== 'cards' && <section className="lens-panel mb-5 !p-0"><Table><thead><tr><Th>{one ? 'Creative' : 'Group'}</Th>{metrics.map((k) => <Th key={k} className="text-right" title={METRICS[k].help}>{METRICS[k].label}</Th>)}{one && <><Th className="text-right">Hook score</Th><Th className="text-right">Click score</Th><Th className="text-right">Convert score</Th></>}</tr></thead>
      <tbody>{rows.map((x) => <tr key={x.key}><Td className={g === 'copy' ? 'min-w-96' : 'min-w-60'}><a href={href(x)} className="flex items-start gap-3"><Media {...ownMedia(x)} className="size-12 shrink-0 rounded-lg" /><span className="min-w-0"><span className={g === 'copy' ? 'line-clamp-4 whitespace-pre-line text-[13px]' : 'line-clamp-2 font-semibold'}>{label(x)}</span><span className="text-[11px] text-muted">{x.ads.length} ad{x.ads.length === 1 ? '' : 's'}</span></span></a></Td>
        {metrics.map((k) => { const v = metric(k).get(x.totals, x.r), p = x.prev && metric(k).get(x.prev, ratios(x.prev)), h = heat(k, v, rows.map((y) => metric(k).get(y.totals, y.r))), good = metric(k).good; return <Td key={k} className="text-right"><span className={h ? `lens-heat is-${h}` : ''}><Val k={k} v={v} cur={cur} hide={hide} /></span>{p && v !== null && good !== 'none' ? <div><Delta v={v / p - 1} good={good} /></div> : null}</Td>; })}
        {one && <><Td className="text-right tabular-nums">{x.scores.hook ?? '—'}</Td><Td className="text-right tabular-nums">{x.scores.click ?? '—'}</Td><Td className="text-right tabular-nums">{x.scores.convert ?? '—'}</Td></>}</tr>)}</tbody></Table></section>}
  </>;
}

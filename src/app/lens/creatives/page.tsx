import { requireLens, read } from '@/modules/lens/context';
import { ownReport } from '@/modules/lens/own-report';
import { flat, metric, METRICS, pickMetrics } from '@/modules/lens/metrics';
import { periodFrom } from '@/modules/growth/page-data';
import { formatMinor } from '@/modules/profit/money';
import { nice, ratios as ratiosOf } from '@/modules/lens/rules';
import { Delta, Flash, Help } from '@/components/growth/ui';
import { Table, Td, Th } from '@/components/ui';
import { Media } from '@/components/lens/client';
import { NoOwn, OwnToolbar } from '@/components/lens/own-toolbar';
import { Grid, heat, Nothing, OwnCard, ownMedia, Panel, ReportActions, short, Title, Val } from '@/components/lens/ui';

export const metadata = { title: 'Top creatives' };
export default async function Creatives({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/creatives';
  const period = periodFrom(sp, st.today), rep = await read(st, (tx) => ownReport(tx, st.brand.id, sp, period, st.lens.min_impressions));
  const metrics = pickMetrics(sp.m), view = ['cards', 'chart', 'table'].includes(sp.v ?? '') ? sp.v! : 'cards', rows = rep.groups.slice(0, 60), m = metric(rep.sort);
  const top = rows.slice(0, 12), vals = top.map((g) => m.get(g.totals, g.r) ?? 0), max = Math.max(...vals, 1e-9), hideBar = st.hide && (m.kind === 'money' || rep.sort === 'roas');
  const label = (k: string) => (['format', 'hook', 'angle', 'offer', 'language'].includes(rep.g) ? nice(k) : k);
  for (const g of rows) g.label = label(g.label);
  return (
    <>
      <Title eyebrow="Your ads" title="Top creatives" actions={<ReportActions path={path} sp={sp} exportKind="own" />}>{short(period.from)} to {short(period.to)}. Results as Meta reports them.</Title>
      <Flash sp={sp} />
      <OwnToolbar path={path} sp={sp} period={period.key} rep={rep} metrics={metrics} view={view} />
      {!rows.length ? <Nothing title="No ad results for this selection"><NoOwn /></Nothing> : <>
        {view === 'chart' && <Panel title={m.label} note={`${m.help}. The first ${top.length} of ${rep.groups.length}.`}>
          {hideBar ? <p className="text-sm text-muted">This figure needs the finance permission. Sort by another metric.</p> : <div className="lens-cols">{top.map((g, i) => <a key={g.key} href={`/lens/creatives/${g.lead.id}`} className="lens-col" title={g.label}><span className="lens-col-val"><Val k={rep.sort} v={m.get(g.totals, g.r)} cur={st.cur} hide={st.hide} /></span><span className="lens-col-track"><span style={{ height: `${Math.max((vals[i]! / max) * 100, vals[i] ? 2 : 0)}%` }} /></span><Media {...ownMedia(g)} className="aspect-square w-full rounded-xl" /><span className="line-clamp-2 text-[11px] font-semibold leading-tight">{g.label}</span></a>)}</div>}
        </Panel>}
        {view === 'cards' && <Grid>{rows.map((g) => <OwnCard key={g.key} g={g} all={rows} metrics={metrics} cur={st.cur} hide={st.hide} href={`/lens/creatives/${g.lead.id}`} />)}</Grid>}
        {view !== 'cards' && <section className="lens-panel mb-5 !p-0"><Table><thead><tr><Th>{rep.g === 'creative' ? 'Creative' : 'Group'}</Th>{metrics.map((k) => <Th key={k} className="text-right" title={METRICS[k].help}>{METRICS[k].label}</Th>)}<Th className="text-right">Hook score</Th><Th className="text-right">Click score</Th></tr></thead>
          <tbody>{rows.map((g) => <tr key={g.key}><Td className="min-w-60"><a href={`/lens/creatives/${g.lead.id}`} className="flex items-center gap-3"><Media {...ownMedia(g)} className="size-12 shrink-0 rounded-lg" /><span className="min-w-0"><span className="line-clamp-2 font-semibold">{g.label}</span><span className="text-[11px] text-muted">{g.ads.length} ad{g.ads.length === 1 ? '' : 's'}</span></span></a></Td>
            {metrics.map((k) => { const v = metric(k).get(g.totals, g.r), p = g.prev && metric(k).get(g.prev, ratiosOf(g.prev)), h = heat(k, v, rows.map((x) => metric(k).get(x.totals, x.r))), good = metric(k).good; return <Td key={k} className="text-right"><span className={h ? `lens-heat is-${h}` : ''}><Val k={k} v={v} cur={st.cur} hide={st.hide} /></span>{p && v !== null && good !== 'none' ? <div><Delta v={v / p - 1} good={good} /></div> : null}</Td>; })}
            <Td className="text-right tabular-nums">{g.scores.hook ?? '—'}</Td><Td className="text-right tabular-nums">{g.scores.click ?? '—'}</Td></tr>)}</tbody></Table></section>}
      </>}
      <div className="mt-5"><Help><p>Scores compare the rows on this page from 0 to 100. A row needs {st.lens.min_impressions.toLocaleString('en-US')} impressions, and at least four rows must qualify.</p><p>Hook is 3-second views divided by impressions. Watch is ThruPlays divided by 3-second views. Click is link clicks divided by impressions. Convert is purchases divided by link clicks.</p><p>Green and red mark the best and worst quarter on this page. Arrows compare with the same number of days before. A high hook or click rate alone does not make a winner: check cost per purchase{st.targets.targetCpa !== null && !st.hide ? ` against your target of ${formatMinor(st.targets.targetCpa, st.cur)}` : ''}.</p></Help></div>
    </>
  );
}

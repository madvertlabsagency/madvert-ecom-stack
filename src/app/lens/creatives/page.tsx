import { requireLens, read } from '@/modules/lens/context';
import { ownReport } from '@/modules/lens/own-report';
import { ownSeries } from '@/modules/lens/queries';
import { flat, pickMetrics } from '@/modules/lens/metrics';
import type { View } from '@/modules/lens/reports';
import { periodFrom } from '@/modules/growth/page-data';
import { formatMinor } from '@/modules/profit/money';
import { Flash, Help } from '@/components/growth/ui';
import { ReportBody } from '@/components/lens/own-report';
import { NoOwn, OwnToolbar } from '@/components/lens/own-toolbar';
import { Nothing, PrintHead, ReportActions, short, Title } from '@/components/lens/ui';

export const metadata = { title: 'Top creatives' };
export default async function Creatives({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/creatives', period = periodFrom(sp, st.today);
  const metrics = pickMetrics(sp.m), view = (['cards', 'chart', 'line', 'table'].includes(sp.v ?? '') ? sp.v : 'cards') as View;
  const { rep, series } = await read(st, async (tx) => ({ rep: await ownReport(tx, st.brand.id, sp, period, st.lens.min_impressions), series: view === 'line' ? await ownSeries(tx, st.brand.id, period.from, period.to, 'day') : undefined })), rows = rep.groups.slice(0, 60);
  return (
    <>
      <PrintHead project={st.brand.name} period={`${short(period.from)} to ${short(period.to)}`} />
      <Title eyebrow="Your ads" title="Top creatives" actions={<ReportActions path={path} sp={sp} exportKind={st.hide ? undefined : 'own'} />}>{short(period.from)} to {short(period.to)}. Results as Meta reports them.</Title>
      <Flash sp={sp} />
      <OwnToolbar path={path} sp={sp} period={period.key} rep={rep} metrics={metrics} view={view} />
      {!rows.length ? <Nothing title="No ad results for this selection"><NoOwn /></Nothing> : <ReportBody rows={rows} total={rep.groups.length} g={rep.g} sort={rep.sort} metrics={metrics} view={view} cur={st.cur} hide={st.hide} series={series} />}
      <div className="mt-5"><Help><p>Scores compare the rows on this page from 0 to 100. A row needs {st.lens.min_impressions.toLocaleString('en-US')} impressions, and at least four rows must qualify.</p><p>Hook is 3-second views divided by impressions. Watch is ThruPlays divided by 3-second views. Click is link clicks divided by impressions. Convert is purchases divided by link clicks.</p><p>Green and red mark the best and worst quarter on this page. Arrows compare with the same number of days before. A high hook or click rate alone does not make a winner: check cost per purchase{st.targets.targetCpa !== null && !st.hide ? ` against your target of ${formatMinor(st.targets.targetCpa, st.cur)}` : ''}.</p></Help></div>
    </>
  );
}

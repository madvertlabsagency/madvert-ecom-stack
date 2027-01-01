import { notFound } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { ownReport } from '@/modules/lens/own-report';
import { ownSeries } from '@/modules/lens/queries';
import { flat, link, pickMetrics } from '@/modules/lens/metrics';
import { arrange, PRESETS, type View } from '@/modules/lens/reports';
import { periodFrom } from '@/modules/growth/page-data';
import { Flash, Help } from '@/components/growth/ui';
import { ReportBody } from '@/components/lens/own-report';
import { NoOwn, OwnToolbar } from '@/components/lens/own-toolbar';
import { Nothing, PrintHead, ReportActions, short, Title } from '@/components/lens/ui';

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) { return { title: PRESETS[(await params).key]?.title ?? 'Report' }; }
export default async function Report({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[]>> }) {
  const { key } = await params, raw = flat(await searchParams), p = Object.hasOwn(PRESETS, key) ? PRESETS[key]! : null;
  if (!p || p.href) notFound();
  const st = await requireLens(), path = `/lens/reports/${key}`, period = periodFrom(raw, st.today), sp = { ...p.fixed, ...raw }, view = (['cards', 'chart', 'line', 'table'].includes(raw.v ?? '') ? raw.v : p.v) as View, metrics = raw.m ? pickMetrics(raw.m) : p.m;
  const { rep, series } = await read(st, async (tx) => ({ rep: await ownReport(tx, st.brand.id, sp, period, st.lens.min_impressions, { g: p.g, s: p.s }), series: view === 'line' ? await ownSeries(tx, st.brand.id, period.from, period.to, 'day') : undefined }));
  const all = arrange(rep.groups, p, st.lens.min_impressions, !!raw.s), rows = all.slice(0, 60), untagged = p.tagged && all.length > 0 && all.every((g) => g.key === 'not tagged');
  return (
    <>
      <PrintHead project={st.brand.name} period={`${short(period.from)} to ${short(period.to)}`} />
      <Title eyebrow={p.kind} title={p.title} actions={<ReportActions path={path} sp={raw} />}>{p.ask} {short(period.from)} to {short(period.to)}, as Meta reports it.</Title>
      <Flash sp={raw} />
      <OwnToolbar path={path} sp={raw} period={period.key} rep={rep} metrics={metrics} view={view} />
      {untagged ? <Nothing title="Tag your ads first">This report groups ads by a tag only your team knows. Open a creative and fill in persona, visual style and theme. <a className="font-semibold text-electric" href="/lens/creatives">Open my creatives</a></Nothing>
        : !rows.length ? <Nothing title="No ad results for this report">{rep.total ? <>No ad in these dates fits. <a className="font-semibold text-electric" href={link(path, {}, { p: '90' })}>Look at 90 days</a></> : <NoOwn />}</Nothing>
        : <ReportBody rows={rows} total={all.length} g={rep.g} sort={rep.sort} metrics={metrics} view={view} cur={st.cur} hide={st.hide} series={series} />}
      <div className="mt-5"><Help>{p.note && <p>{p.note}</p>}<p>Rates are worked out after adding up all ads in a row. Rows with fewer than {st.lens.min_impressions.toLocaleString('en-US')} impressions come last when a rate decides the order. Arrows compare with the same number of days before.</p></Help></div>
    </>
  );
}

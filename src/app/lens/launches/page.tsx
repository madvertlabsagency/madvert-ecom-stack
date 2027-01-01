import { requireLens, read } from '@/modules/lens/context';
import { ownReport } from '@/modules/lens/own-report';
import { launches } from '@/modules/lens/queries';
import { flat, link, pickMetrics } from '@/modules/lens/metrics';
import { LAUNCH_LABEL, type LaunchState } from '@/modules/lens/rules';
import { periodFrom } from '@/modules/growth/page-data';
import { formatMinor } from '@/modules/profit/money';
import { Flash } from '@/components/growth/ui';
import { NoOwn, OwnToolbar } from '@/components/lens/own-toolbar';
import { Grid, Kpi, Nothing, OwnCard, ReportActions, short, Title } from '@/components/lens/ui';

export const metadata = { title: 'Launch analysis' };
const TONE: Record<LaunchState, string> = { winner: 'lens-tier-win', testing: 'lens-tier-test', missed: 'lens-tier-out', spent_no_target: 'lens-tier-pro' };
export default async function Launches({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/launches', period = periodFrom(sp, st.today), T = st.targets;
  const rep = await read(st, (tx) => ownReport(tx, st.brand.id, sp, period, st.lens.min_impressions));
  const all = launches(rep.groups, T).filter((l) => l.launched >= period.from), rows = all.filter((l) => !sp.state || l.state === sp.state);
  const n = (s: LaunchState) => all.filter((l) => l.state === s).length, judged = all.length - n('testing');
  const weeks = [...new Set(rows.map((r) => r.launched))];
  return (
    <>
      <Title eyebrow="Your ads" title="Launch analysis" actions={<ReportActions path={path} sp={sp} />}>What you launched from {short(period.from)} to {short(period.to)}, and what happened after it had enough spend{st.hide ? '' : ` (${formatMinor(T.minSpend, st.cur)})`}.</Title>
      <Flash sp={sp} />
      <OwnToolbar path={path} sp={sp} period={period.key} rep={rep} metrics={pickMetrics(sp.m)} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Launched" value={all.length} href={link(path, sp, { state: undefined })} sub="Show all" />
        <Kpi label="Still testing" value={n('testing')} href={link(path, sp, { state: 'testing' })} sub="Not enough spend to judge" />
        <Kpi label="Winners" value={n('winner')} href={link(path, sp, { state: 'winner' })} sub={T.targetCpa === null && T.targetRoas === null ? 'Set a target to judge' : judged ? `${Math.round((n('winner') / judged) * 100)}% of judged launches` : 'None judged yet'} />
        <Kpi label="Missed target" value={n('missed')} href={link(path, sp, { state: 'missed' })} sub="Enough spend, target not met" />
      </div>
      {T.targetCpa === null && T.targetRoas === null && <p className="lens-panel mb-5 !py-3 text-sm">No target is set, so no ad can be called a winner. <a className="font-semibold text-electric" href="/marketing/settings">Set a target cost per purchase or ROAS</a>.</p>}
      {!rows.length ? <Nothing title="No launches in these dates"><NoOwn /></Nothing> : weeks.map((w) => <section key={w} className="mb-7"><h2 className="mb-3 text-sm font-extrabold">{short(w)}</h2><Grid>{rows.filter((r) => r.launched === w).map((g) => <OwnCard key={g.key} g={g} all={rows} metrics={pickMetrics(sp.m)} cur={st.cur} hide={st.hide} href={`/lens/creatives/${g.lead.id}`} badge={<span className={`lens-tier ${TONE[g.state]}`}>{LAUNCH_LABEL[g.state]}</span>} />)}</Grid></section>)}
    </>
  );
}

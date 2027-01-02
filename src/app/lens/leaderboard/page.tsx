import { requireLens, read } from '@/modules/lens/context';
import { ownReport } from '@/modules/lens/own-report';
import { flat, metric } from '@/modules/lens/metrics';
import { ratios } from '@/modules/lens/rules';
import { periodFrom } from '@/modules/growth/page-data';
import { Delta, Flash } from '@/components/growth/ui';
import { Media } from '@/components/lens/client';
import { NoOwn, OwnToolbar } from '@/components/lens/own-toolbar';
import { Nothing, ownMedia, ReportActions, ScoreRow, short, Title, Val } from '@/components/lens/ui';

export const metadata = { title: 'Leaderboard' };
export default async function Leaderboard({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const sp = flat(await searchParams), st = await requireLens(), path = '/lens/leaderboard', period = periodFrom(sp.p || sp.from ? sp : { ...sp, p: '7' }, st.today);
  const rep = await read(st, (tx) => ownReport(tx, st.brand.id, sp, period, st.lens.min_impressions)), m = metric(rep.sort), rows = rep.groups.slice(0, 15);
  const before = rep.groups.filter((g) => g.prev).map((g) => ({ key: g.key, v: m.get(g.prev!, ratios(g.prev!)) })).filter((x) => x.v !== null).sort((a, b) => (m.good === 'down' ? a.v! - b.v! : b.v! - a.v!)).map((x) => x.key);
  return (
    <>
      <Title eyebrow="Your ads" title="Leaderboard" actions={<ReportActions path={path} sp={sp} />}>Ranked by {m.label.toLowerCase()}, {short(period.from)} to {short(period.to)}. Movement is against the days just before.</Title>
      <Flash sp={sp} />
      <OwnToolbar path={path} sp={sp} period={period.key} rep={rep} />
      {!rows.length ? <Nothing title="Nothing ran in these dates"><NoOwn /></Nothing> : <ol className="grid gap-3">{rows.map((g, i) => { const was = before.indexOf(g.key), v = m.get(g.totals, g.r), p = g.prev && m.get(g.prev, ratios(g.prev)); return (
        <li key={g.key}><a href={`/lens/creatives/${g.lead.id}`} className="lens-panel lift grid grid-cols-[2.5rem_4rem_1fr] items-center gap-4 !p-3.5 md:grid-cols-[3rem_4.5rem_1fr_9rem_15rem]">
          <span className="text-center"><span className={i < 3 ? 'text-gradient mx-auto text-3xl font-extrabold' : 'text-2xl font-extrabold text-muted'}>{i + 1}</span><span className="block text-[10px] font-bold text-muted">{was < 0 ? 'New' : was === i ? 'Same' : was > i ? `Up ${was - i}` : `Down ${i - was}`}</span></span>
          <Media {...ownMedia(g)} className="aspect-square rounded-xl" />
          <span className="min-w-0"><span className="line-clamp-2 font-bold">{g.label}</span><span className="block truncate text-xs text-muted">{g.lead.campaign}</span></span>
          <span className="max-md:col-start-3"><span className="block text-xl font-extrabold"><Val k={rep.sort} v={v} cur={st.cur} hide={st.hide} /></span>{p && v !== null ? <Delta v={v / p - 1} good={m.good === 'down' ? 'down' : 'up'} /> : <span className="text-[11px] text-muted">{m.label}</span>}</span>
          <span className="max-md:col-span-3"><ScoreRow s={g.scores} /></span></a></li>); })}</ol>}
    </>
  );
}

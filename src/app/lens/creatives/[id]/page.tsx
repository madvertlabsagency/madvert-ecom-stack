import { notFound } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { groupOwn, ownAds, ownDays } from '@/modules/lens/queries';
import { flat, metric, METRICS, type MetricKey } from '@/modules/lens/metrics';
import { nice, ratios } from '@/modules/lens/rules';
import { periodFrom } from '@/modules/growth/page-data';
import { claimFlags } from '@/modules/research/text';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Table, Td, Th } from '@/components/ui';
import { tagAction } from '../../actions';
import { Media } from '@/components/lens/client';
import { ownMedia, Panel, PeriodMenu, ScoreRow, short, Title, Toolbar, Val } from '@/components/lens/ui';

export const metadata = { title: 'Creative' };
/** Official approval wording that food supplements cannot carry. */
const APPROVAL = /\b(fda|drap)[\s-]*(approved|certified)\b|\bapproved by (the )?(fda|drap)\b|\bfda,[^.\n]{0,40}approved\b/i;
export default async function Creative({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const period = periodFrom(sp.p || sp.from ? sp : { p: '90' }, st.today);
  const { all, days, lead } = await read(st, async (tx) => {
    const all = await ownAds(tx, st.brand.id, period.from, period.to), lead = all.find((a) => a.id === id);
    const ids = lead ? all.filter((a) => a.creative === lead.creative && lead.creative || a.id === id).map((a) => a.id) : [];
    return { all, lead, days: ids.length ? await ownDays(tx, st.brand.id, ids, period.from, period.to) : [] };
  });
  if (!lead) notFound();
  const groups = groupOwn(all, 'creative', st.lens.min_impressions), g = groups.find((x) => x.ads.some((a) => a.id === id))!;
  const copy = `${lead.headline ?? ''}\n${lead.body ?? ''}`, flags = claimFlags(copy); if (APPROVAL.test(copy)) flags.unshift('official approval wording');
  const max = Math.max(...days.map((d) => d.impressions), 1);
  return (
    <>
      <Title eyebrow="Your creative" title={lead.name} actions={<Toolbar>{st.caps.operate && <a className="lens-pill lens-pill-on" href={`/lens/briefs/new?angle=${lead.angle}`}>Brief a new version</a>}<PeriodMenu path={`/lens/creatives/${id}`} sp={sp} current={period.key} /></Toolbar>}>{lead.campaign}. First seen {short(lead.launched)}.</Title>
      <Flash sp={sp} />
      <div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
        <div><div className="lens-panel mb-5 !p-3"><Media {...ownMedia(g)} fit="contain" className="aspect-[4/5] rounded-2xl" /></div>
          <Panel title="Your tags" note="Used by the persona, visual style and theme reports."><form action={tagAction} className="grid gap-3"><input type="hidden" name="adId" value={id} />{([['persona', 'Persona', 'Busy office worker'], ['visual', 'Visual style', 'Person to camera'], ['theme', 'Message theme', 'Evening energy']] as const).map(([k, l, h]) => <Label key={k}>{l}<Input name={k} maxLength={60} list={`tags-${k}`} placeholder={h} defaultValue={lead[k] === 'not tagged' ? '' : lead[k]} /><datalist id={`tags-${k}`}>{[...new Set(all.map((a) => a[k]))].filter((x) => x !== 'not tagged').map((x) => <option key={x} value={x} />)}</datalist></Label>)}<Button variant="outline" disabled={!st.caps.operate}>Save tags</Button></form></Panel>
          {flags.length > 0 && <Panel title="Check this wording" note="These words can get an ad rejected or mislead a buyer. A person must check them before the ad keeps running."><p className="flex flex-wrap gap-1.5">{flags.map((f) => <span key={f} className="lens-tier lens-tier-test">{f}</span>)}</p></Panel>}</div>
        <div className="min-w-0">
          <Panel title="Results" note={`${short(period.from)} to ${short(period.to)}`}><dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">{(Object.keys(METRICS) as MetricKey[]).map((k) => <div key={k}><dt className="text-[11px] font-semibold text-muted" title={METRICS[k].help}>{METRICS[k].label}</dt><dd className="text-lg font-extrabold"><Val k={k} v={metric(k).get(g.totals, g.r)} cur={st.cur} hide={st.hide} /></dd></div>)}</dl><ScoreRow s={g.scores} /></Panel>
          <Panel title="Day by day" note="Impressions per day. The table below holds every number."><div className="lens-days" role="img" aria-label={`Impressions on ${days.length} days`}>{days.map((d) => <span key={d.day} title={`${short(d.day)}: ${d.impressions.toLocaleString('en-US')} impressions`} style={{ height: `${Math.max((d.impressions / max) * 100, 2)}%` }} />)}</div>
            <div className="mt-4 max-h-80 overflow-y-auto"><Table><thead><tr><Th>Day</Th>{(['spend', 'impressions', 'hook', 'ctr', 'purchases'] as MetricKey[]).map((k) => <Th key={k} className="text-right">{METRICS[k].label}</Th>)}</tr></thead><tbody>{[...days].reverse().map((d) => { const t = { spend: d.spend, impressions: d.impressions, clicks: d.clicks, purchases: d.purchases, v3: d.v3, lpv: 0, atc: 0, ic: 0, value: 0, plays: 0, thru: null, p25: 0, p50: 0, p75: 0, p100: 0, all: 0 }, r = ratios(t); return <tr key={d.day}><Td>{short(d.day)}</Td>{(['spend', 'impressions', 'hook', 'ctr', 'purchases'] as MetricKey[]).map((k) => <Td key={k} className="text-right"><Val k={k} v={metric(k).get(t, r)} cur={st.cur} hide={st.hide} /></Td>)}</tr>; })}</tbody></Table></div></Panel>
          <Panel title="Message"><p className="mb-3 flex flex-wrap gap-1.5">{[lead.format, `${nice(lead.hook)} hook`, nice(lead.angle), `Offer: ${nice(lead.offer).toLowerCase()}`, nice(lead.language)].map((x) => <span key={x} className="lens-tag">{nice(x)}</span>)}</p>{lead.headline && <p className="font-bold">{lead.headline}</p>}<p className="mt-1 whitespace-pre-line text-sm text-muted">{lead.body ?? 'The ad text was not available from the source.'}</p>{lead.landing_url && <p className="mt-3 truncate text-xs text-muted">Sends people to {lead.landing_url}</p>}</Panel>
          {g.ads.length > 1 && <Panel title={`Used in ${g.ads.length} ads`}><ul className="grid gap-1 text-sm">{g.ads.map((a) => <li key={a.id}>{a.name} <span className="text-muted">{a.campaign}{a.ad_set ? `, ${a.ad_set}` : ''}</span></li>)}</ul></Panel>}
        </div>
      </div>
    </>
  );
}

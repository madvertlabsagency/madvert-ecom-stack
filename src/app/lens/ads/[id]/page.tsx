import { notFound } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { nice } from '@/modules/lens/rules';
import { flat } from '@/modules/lens/metrics';
import { claimFlags } from '@/modules/research/text';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Select } from '@/components/ui';
import { AdCard, FbLink, Grid, mediaOf, Panel, short, TierBadge, Title } from '@/components/lens/ui';
import { Media } from '@/components/lens/client';
import { briefAction, labelsAction, saveToBoardAction } from '../../actions';

export const metadata = { title: 'Competitor ad' };
export default async function Ad({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await read(st, async (tx) => {
    const [row] = await tx`select competitor_id from lens.competitor_ads where id = ${id} and brand_id = ${st.brand.id}`;
    if (!row) return null;
    return { all: await competitorAds(tx, st.brand.id, st.lens.winner_days, row.competitor_id), boards: await tx<{ id: string; name: string }[]>`select id, name from lens.boards where brand_id = ${st.brand.id} order by name`, ranks: await tx<{ day: string; rank: number | null }[]>`select day::text, rank from lens.sightings where ad_id = ${id} order by day desc limit 30` };
  });
  const a = d?.all.find((x) => x.id === id);
  if (!d || !a) notFound();
  const m = mediaOf(a), same = d.all.filter((x) => x.concept === a.concept && x.id !== a.id).sort((x, y) => y.days - x.days), flags = claimFlags(`${a.headline} ${a.excerpt}`);
  return (
    <>
      <Title eyebrow={a.competitor} title={a.headline ?? 'Ad without a headline'} actions={<><FbLink id={a.external_id} /><form action={briefAction}><input type="hidden" name="adId" value={a.id} /><Button disabled={!st.caps.operate}>Make our own version</Button></form></>} />
      <Flash sp={sp} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,26rem)_1fr]">
        <div className="lens-panel h-fit !p-3">{m.video ? <video controls playsInline preload="metadata" poster={m.img ?? undefined} src={m.video} className="aspect-[4/5] w-full rounded-2xl bg-black object-contain" /> : <Media {...m} alt={a.headline ?? 'Ad picture'} fit="contain" className="aspect-[4/5] rounded-2xl" />}</div>
        <div className="min-w-0">
          <Panel><div className="flex flex-wrap items-center gap-3"><TierBadge tier={a.tier} /><span className="text-sm font-bold">Signal {a.score} of 100</span></div>
            <p className="mt-4 text-5xl font-extrabold tracking-tight">{a.days} <span className="text-lg text-muted">day{a.days === 1 ? '' : 's'}</span></p>
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">{[['Test started', short(a.launched_on)], [a.status === 'active' ? 'Last seen running' : 'Stopped', short(a.paused_on ?? a.last_seen_on)], ['Impression rank', a.rank ? `Number ${a.rank}` : 'Not running'], ['Format', nice(a.format)], ['Button', a.cta ? nice(a.cta.toLowerCase()) : '—'], ['Product', a.product ?? '—']].map(([l, v]) => <div key={l}><dt className="text-[11px] font-semibold text-muted">{l}</dt><dd className="font-bold">{v}</dd></div>)}</dl>
            <ul className="mt-5 grid gap-1 border-t border-line pt-4 text-sm">{a.reasons.map((r) => <li key={r}>{r}.</li>)}</ul><p className="mt-2 text-xs text-muted">Their spend and sales are not public, so this is a signal and not proof of profit.</p></Panel>
          <Panel title="Message"><p className="text-sm">{a.excerpt ? `${a.excerpt}${a.excerpt.length >= 160 ? '…' : ''}` : 'No text.'}</p><p className="mt-3 flex flex-wrap gap-1.5">{[`${nice(a.hook)} hook`, nice(a.angle), a.offer === 'none' ? 'No offer' : nice(a.offer), nice(a.language), ...(a.partner ? [`With ${a.partner}`] : []), ...a.labels].map((x) => <span key={x} className="lens-tag">{x}</span>)}</p>{flags.length > 0 && <p className="mt-3 text-xs font-semibold text-amber-700 dark:text-amber-300">Their text makes health claims ({flags.join(', ')}). Do not repeat them.</p>}<p className="mt-3 text-xs text-muted">This is the start of the text only. The full ad is in the Meta Ad Library.</p></Panel>
          {d.ranks.length > 1 && <Panel title="Impression rank by day" note="Number 1 is the most shown of their running ads."><p className="flex flex-wrap gap-1.5">{d.ranks.map((r) => <span key={r.day} className="lens-tag">{short(r.day)}: {r.rank ?? '—'}</span>)}</p></Panel>}
          <Panel title="Keep it"><form action={saveToBoardAction} className="grid items-end gap-3 sm:grid-cols-2"><input type="hidden" name="adId" value={a.id} /><Label>Board<Select name="boardId"><option value="">Choose a board</option>{d.boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Label><Label>Or a new board<Input name="newBoard" maxLength={120} placeholder="Shilajit ideas" /></Label><Label>Note<Input name="note" maxLength={500} placeholder="What to learn from it" /></Label><Button disabled={!st.caps.operate}>Save to board</Button></form>
            <form action={labelsAction} className="mt-4 grid items-end gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_auto]"><input type="hidden" name="adId" value={a.id} /><Label>Your labels, separated by commas<Input name="labels" defaultValue={a.labels.join(', ')} /></Label><Button variant="outline" disabled={!st.caps.operate}>Save labels</Button></form></Panel>
        </div>
      </div>
      {same.length > 0 && <Panel title={`${same.length} more ad${same.length === 1 ? '' : 's'} with this message`}><Grid>{same.slice(0, 10).map((x) => <AdCard key={x.id} ad={x} showBrand={false} />)}</Grid></Panel>}
    </>
  );
}

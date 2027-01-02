import { notFound } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { AWARENESS, clock, nice, STYLES } from '@/modules/lens/rules';
import { flat, link } from '@/modules/lens/metrics';
import { claimFlags } from '@/modules/research/text';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Select } from '@/components/ui';
import { AdCard, FbLink, Grid, mediaOf, Nothing, Panel, short, Tabs, TierBadge, Title } from '@/components/lens/ui';
import { CopyText, Media, ShareButton, Transcript } from '@/components/lens/client';
import { labelsAction, saveToBoardAction, transcriptAction } from '../../actions';

export const metadata = { title: 'Ad' };
const TABS = [['details', 'Details'], ['transcript', 'Transcript'], ['copy', 'Ad copy'], ['similar', 'Same message']] as const;
export default async function Ad({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens(), path = `/lens/ads/${id}`;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await read(st, async (tx) => {
    const [row] = await tx`select competitor_id, concept, body, transcript, source_ref from lens.competitor_ads where id = ${id} and brand_id = ${st.brand.id}`;
    if (!row) return null;
    return { row, all: await competitorAds(tx, st.brand.id, st.lens.winner_days, row.competitor_id), boards: await tx<{ id: string; name: string }[]>`select id, name from lens.boards where brand_id = ${st.brand.id} order by name`, ranks: await tx<{ day: string; rank: number | null }[]>`select day::text, rank from lens.sightings where ad_id = ${id} order by day desc limit 30`,
      // Every wording this brand runs for the same product or message, with how long each one lasted.
      copies: await tx<{ id: string; body: string; headline: string | null }[]>`select id, body, headline from lens.competitor_ads where competitor_id = ${row.competitor_id} and body is not null and (concept = ${row.concept} or (product is not null and product = (select product from lens.competitor_ads where id = ${id})))` };
  });
  const a = d?.all.find((x) => x.id === id);
  if (!d || !a) notFound();
  const m = mediaOf(a), same = d.all.filter((x) => x.concept === a.concept && x.id !== a.id).sort((x, y) => y.days - x.days), body = (d.row.body as string | null) ?? a.excerpt ?? '', flags = claimFlags(`${a.headline} ${body}`), lines = (d.row.transcript ?? []) as { s: number; e: number; t: string }[];
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : 'details', by = new Map(d.all.map((x) => [x.id, x])), groups = new Map<string, { body: string; headlines: Set<string>; ads: string[] }>();
  for (const c of d.copies) { const k = c.body.replace(/\s+/g, ' ').trim(), g = groups.get(k) ?? { body: c.body, headlines: new Set<string>(), ads: [] }; if (c.headline) g.headlines.add(c.headline); g.ads.push(c.id); groups.set(k, g); }
  const copies = [...groups.values()].map((g) => ({ ...g, longest: Math.max(...g.ads.map((x) => by.get(x)?.days ?? 0)), running: g.ads.filter((x) => by.get(x)?.status === 'active').length, here: g.ads.includes(id) })).sort((x, y) => Number(y.here) - Number(x.here) || y.longest - x.longest);
  const video = m.video ? <video controls playsInline preload="metadata" poster={m.img ?? undefined} src={m.video} className="aspect-[4/5] w-full rounded-2xl bg-black object-contain" /> : <Media {...m} alt={a.headline ?? 'Ad picture'} fit="contain" className="aspect-[4/5] rounded-2xl" />;
  return (
    <>
      <Title eyebrow={a.creator ? `${a.competitor} with ${a.creator}` : a.competitor} title={a.headline ?? 'Ad without a headline'} actions={<><ShareButton /><FbLink id={a.external_id} />{st.caps.operate && <a className="lens-pill lens-pill-on" href={`/lens/briefs/new?ad=${a.id}`}><Sparkles aria-hidden className="size-3.5" />Create same for us</a>}</>} />
      <Flash sp={sp} />
      <Tabs current={tab} items={TABS.filter(([k]) => (k !== 'transcript' || a.format === 'video') && (k !== 'similar' || same.length)).map(([key, label]) => ({ key, label: key === 'copy' && copies.length > 1 ? `${label} ${copies.length}` : key === 'similar' ? `${label} ${same.length}` : label, href: link(path, {}, { tab: key === 'details' ? undefined : key }) }))} />
      {tab === 'details' && <div className="grid gap-5 lg:grid-cols-[minmax(0,26rem)_1fr]">
        <div className="lens-panel h-fit !p-3">{video}</div>
        <div className="min-w-0">
          <Panel><div className="flex flex-wrap items-center gap-3"><TierBadge tier={a.tier} /><span className="text-sm font-bold">Signal {a.score} of 100</span></div>
            <p className="mt-4 text-5xl font-extrabold tracking-tight">{a.days} <span className="text-lg text-muted">day{a.days === 1 ? '' : 's'}</span></p>
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">{[['Test started', short(a.launched_on)], [a.status === 'active' ? 'Last seen running' : 'Stopped', short(a.paused_on ?? a.last_seen_on)], ['Impression rank', a.rank ? `Number ${a.rank}` : 'Not running'], ['Look', STYLES[a.style as keyof typeof STYLES]], ...(a.duration_s !== null ? [['Length', clock(a.duration_s)]] : []), ['Viewer is probably', AWARENESS[a.awareness]], ['Button', a.cta ? nice(a.cta.toLowerCase()) : '—'], ['Product', a.product ?? '—']].map(([l, v]) => <div key={l}><dt className="text-[11px] font-semibold text-muted">{l}</dt><dd className="font-bold">{v}</dd></div>)}</dl>
            <ul className="mt-5 grid gap-1 border-t border-line pt-4 text-sm">{a.reasons.map((r) => <li key={r}>{r}.</li>)}</ul><p className="mt-2 text-xs text-muted">Their spend and sales are not public, so this is a signal and not proof of profit.</p></Panel>
          <Panel title="Ad text" action={body ? <CopyText value={body} /> : undefined}><p className="whitespace-pre-line text-sm leading-relaxed">{body || 'No text.'}</p><p className="mt-3 flex flex-wrap gap-1.5">{[`${nice(a.hook)} hook`, nice(a.angle), a.offer === 'none' ? 'No offer' : nice(a.offer), nice(a.language), ...a.labels].map((x) => <span key={x} className="lens-tag">{x}</span>)}</p>{flags.length > 0 && <p className="mt-3 text-xs font-semibold text-amber-700 dark:text-amber-300">Their text makes health claims ({flags.join(', ')}). Do not repeat them.</p>}{a.landing_url && <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted"><a className="min-w-0 truncate font-semibold text-electric" href={a.landing_url} target="_blank" rel="noreferrer noopener">{a.landing_url.replace(/^https?:\/\/(www\.)?/, '').replace(/\?.*$/, '')}</a><CopyText value={a.landing_url} label="Copy page link" /></p>}</Panel>
          {d.ranks.length > 1 && <Panel title="Impression rank by day" note="Number 1 is the most shown of their running ads."><p className="flex flex-wrap gap-1.5">{d.ranks.map((r) => <span key={r.day} className="lens-tag">{short(r.day)}: {r.rank ?? '—'}</span>)}</p></Panel>}
          {st.caps.operate && <Panel title="Keep it"><form action={saveToBoardAction} className="grid items-end gap-3 sm:grid-cols-2"><input type="hidden" name="adId" value={a.id} /><Label>Board<Select name="boardId"><option value="">Choose a board</option>{d.boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Label><Label>Or a new board<Input name="newBoard" maxLength={120} placeholder="Shilajit ideas" /></Label><Label>Note<Input name="note" maxLength={500} placeholder="What to learn from it" /></Label><Button>Save to board</Button></form>
            <form action={labelsAction} className="mt-4 grid items-end gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_auto]"><input type="hidden" name="adId" value={a.id} /><Label>Your labels, separated by commas<Input name="labels" defaultValue={a.labels.join(', ')} /></Label><Button variant="outline">Save labels</Button></form></Panel>}
        </div>
      </div>}
      {tab === 'transcript' && (lines.length ? <Panel title={lines.some((l) => l.e > 0) ? 'What they say, second by second' : 'What they say'} note={`${lines.some((l) => l.e > 0) ? 'Press a line to jump to it. ' : 'This source gives the words without times. '}Use it to study the structure: the words belong to the brand, so write your own.`}><Transcript video={m.video} poster={m.img ?? null} lines={lines} /></Panel>
        : <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_1fr]"><div className="lens-panel h-fit !p-3">{video}</div><Nothing title={a.transcript_state === 'no_speech' ? 'Nobody speaks in this video' : a.transcript_state === 'requested' ? 'Transcript on its way' : 'No transcript yet'}>{a.transcript_state === 'no_speech' ? 'It works with music, pictures and text on screen.' : a.transcript_state === 'requested' ? 'It arrives with the next Get new ads.' : a.transcript_state === 'none' && st.caps.operate ? <form action={transcriptAction}><input type="hidden" name="adId" value={a.id} /><p className="mb-4">Ask for it once and it arrives with the next Get new ads.</p><Button>Get the transcript</Button></form> : 'The source has no transcript for this video.'}</Nothing></div>)}
      {tab === 'copy' && (copies.length ? <div className="grid gap-4 lg:grid-cols-2">{copies.map((c, n) => <Panel key={n} className="!mb-0" title={c.here ? 'In this ad' : `Version ${n + 1}`} note={`Used in ${c.ads.length} ad${c.ads.length === 1 ? '' : 's'}, ${c.running} running. Longest run: ${c.longest} days.`} action={<CopyText value={c.body} label="Copy text" />}><p className="max-h-80 overflow-y-auto whitespace-pre-line text-sm leading-relaxed">{c.body}</p>{c.headlines.size > 0 && <p className="mt-3 border-t border-line pt-3 text-xs"><b>Headlines:</b> {[...c.headlines].join(' / ')}</p>}</Panel>)}</div> : <Nothing title="This ad has no text" />)}
      {tab === 'similar' && <Grid>{same.slice(0, 40).map((x) => <AdCard key={x.id} ad={x} showBrand={false} />)}</Grid>}
    </>
  );
}

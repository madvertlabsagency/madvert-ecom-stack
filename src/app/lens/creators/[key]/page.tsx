import { notFound } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { compact, creators, unusual } from '@/modules/lens/creators';
import { OUTREACH } from '@/modules/lens/operations';
import { flat } from '@/modules/lens/metrics';
import { median, nice } from '@/modules/lens/rules';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Select, Textarea } from '@/components/ui';
import { CopyText } from '@/components/lens/client';
import { AdCard, Grid, Kpi, Panel, short, Title } from '@/components/lens/ui';
import { outreachAction, removeOutreachAction } from '../../actions';

export const metadata = { title: 'Creator' };
export default async function CreatorPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string>> }) {
  const key = decodeURIComponent((await params).key), sp = flat(await searchParams), st = await requireLens();
  const c = (await read(st, async (tx) => creators(tx, st.brand.id, await competitorAds(tx, st.brand.id, st.lens.winner_days)))).find((x) => x.key === key);
  if (!c) notFound();
  const first = c.name.replace(/^@/, '').split(/\s/)[0], pitch = `Assalam o alaikum ${first}, main ${st.brand.name} ki team se hoon. Aap ka content dekha, aur aap ka andaz hamare customers ke liye acha lagega. Kya aap paid collaboration leti ya lete hain? 1 Reel aur us video ko ads mein chalane ki ijazat ke liye apna rate bata dein. Shukriya.`;
  return (
    <>
      <Title eyebrow="Creator" title={c.name} actions={c.handle && <a className="lens-pill lens-pill-on" href={`https://www.instagram.com/${c.handle}/`} target="_blank" rel="noreferrer noopener">Open Instagram<ArrowUpRight aria-hidden className="size-3.5" /></a>}>{[c.handle && `@${c.handle}`, c.city, c.niches.map(nice).join(', ')].filter(Boolean).join('. ')}</Title>
      <Flash sp={sp} />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5"><Kpi label="Followers" value={compact(c.followers)} /><Kpi label="Engagement" value={c.engagement === null ? '—' : `${c.engagement}%`} sub={unusual(c.engagement) ? 'Unusually high, check recent posts' : undefined} /><Kpi label="Average Reel views" value={compact(c.reel_plays)} /><Kpi label="Ads running now" value={c.running} sub={`${c.ads.length} found in total`} /><Kpi label="Median life of their ads" value={c.ads.length ? `${median(c.ads.map((a) => a.days))} days` : '—'} /></div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Your outreach" note="Only your team sees this."><form action={outreachAction} className="grid gap-3 sm:grid-cols-2"><input type="hidden" name="key" value={c.key} /><input type="hidden" name="name" value={c.name} />
          <Label>Status<Select name="status" defaultValue={c.status ?? 'shortlist'}>{Object.entries(OUTREACH).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>{!st.hide && <Label>Their quoted price ({st.cur})<Input name="quoted" inputMode="decimal" defaultValue={c.quoted === null ? '' : c.quoted / 100} /></Label>}
          <Label className="sm:col-span-2">What you get for it<Input name="deliverables" maxLength={300} defaultValue={c.deliverables ?? ''} placeholder="1 Reel, 3 hooks, ad usage for 3 months" /></Label><Label className="sm:col-span-2">Notes<Textarea name="note" maxLength={600} defaultValue={c.note ?? ''} /></Label>
          <div className="flex gap-2"><Button disabled={!st.caps.operate}>Save</Button></div></form>{c.status && st.caps.operate && <form action={removeOutreachAction} className="mt-3"><input type="hidden" name="key" value={c.key} /><button className="text-xs font-semibold text-muted hover:underline">Remove from outreach</button></form>}</Panel>
        <div><Panel title="First message" note="Copy it, change what you like, and send it on Instagram yourself." action={<CopyText value={pitch} label="Copy message" />}><p className="text-sm leading-relaxed">{pitch}</p></Panel>
          <Panel title="Where the figures come from"><p className="text-sm">{c.source_url ? <a className="font-semibold text-electric" href={c.source_url} target="_blank" rel="noreferrer noopener">{c.source}</a> : c.source}{c.checked_on ? `, checked ${short(c.checked_on)}` : ''}.</p><p className="mt-1 text-xs text-muted">What a brand paid this creator is not public, so it is not shown.</p></Panel></div>
      </div>
      {c.ads.length > 0 && <Panel title={`Ads with ${c.brands.join(', ')}`}><Grid>{[...c.ads].sort((a, b) => b.score - a.score).map((a) => <AdCard key={a.id} ad={a} />)}</Grid></Panel>}
    </>
  );
}

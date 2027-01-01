import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { flat } from '@/modules/lens/metrics';
import { AWARENESS, nice } from '@/modules/lens/rules';
import { ANGLE_OPTIONS, FORMATS } from '@/modules/lens/playbook';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Select } from '@/components/ui';
import { Media } from '@/components/lens/client';
import { mediaOf, Panel, TierBadge, Title } from '@/components/lens/ui';
import { briefAction } from '../../actions';

export const metadata = { title: 'Write a brief' };
export default async function NewBrief({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), id = /^[0-9a-f-]{36}$/.test(sp.ad ?? '') ? sp.ad! : null;
  const d = await read(st, async (tx) => {
    const [row] = id ? await tx`select competitor_id from lens.competitor_ads where id = ${id} and brand_id = ${st.brand.id}` : [];
    return { ad: row ? (await competitorAds(tx, st.brand.id, st.lens.winner_days, row.competitor_id)).find((a) => a.id === id) : undefined, products: (await tx`select distinct body->'plan'->>'product' as p from growth.briefs where brand_id = ${st.brand.id} and body->'plan'->>'product' <> ''`).map((r) => r.p as string) };
  });
  const a = d.ad, angle = a?.angle ?? sp.angle ?? 'other', format = sp.format && sp.format in FORMATS ? sp.format : a ? (a.format === 'video' ? 'ugc_video' : a.format === 'carousel' ? 'carousel' : 'static') : 'ugc_video', len = a?.duration_s ? (a.duration_s < 22 ? 15 : a.duration_s < 38 ? 30 : a.duration_s < 53 ? 45 : 60) : 30;
  return (
    <>
      <Title eyebrow="Create" title={a ? 'Create same for us' : 'Write a brief'}>{a ? 'The same idea, in our own words. You get hooks, a timed script, scenes and a shot list to edit.' : 'Answer a few questions. You get a full first draft: hooks, a timed script, scenes and a shot list.'}</Title>
      <Flash sp={sp} />
      <div className={a ? 'grid gap-5 lg:grid-cols-[20rem_1fr]' : 'max-w-4xl'}>
        {a && <div className="lens-panel h-fit !p-3"><a href={`/lens/ads/${a.id}`}><Media {...mediaOf(a)} alt={a.headline ?? 'Ad'} className="aspect-[4/5] rounded-2xl" /></a><div className="p-2 pt-3"><TierBadge tier={a.tier} /><p className="mt-2 text-sm font-bold">{a.competitor}</p><p className="text-xs text-muted">Ran {a.days} days. {nice(a.hook)} hook, {nice(a.angle).toLowerCase()}. It stays linked to the brief as inspiration.</p></div></div>}
        <Panel><form action={briefAction} className="grid gap-4 sm:grid-cols-2">{a && <input type="hidden" name="adId" value={a.id} />}
          <Label className="sm:col-span-2">Product<Input name="product" required maxLength={100} list="products" placeholder="Shilajit honey sticks" defaultValue={sp.product ?? ''} /><datalist id="products">{d.products.map((p) => <option key={p} value={p} />)}</datalist></Label>
          <Label>Message<Select name="angle" defaultValue={ANGLE_OPTIONS.includes(angle) ? angle : 'other'}>{ANGLE_OPTIONS.map((k) => <option key={k} value={k}>{k === 'other' ? 'General' : nice(k)}</option>)}</Select></Label>
          <Label>How much does the viewer know?<Select name="awareness" defaultValue={a?.awareness ?? sp.awareness ?? 'problem_aware'}>{Object.entries(AWARENESS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>
          <Label>Format<Select name="format" defaultValue={format}>{Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</Select></Label>
          <Label>Length of a video<Select name="seconds" defaultValue={String(len)}>{[15, 30, 45, 60].map((n) => <option key={n} value={n}>{n} seconds</option>)}</Select></Label>
          <Label>Script language<Select name="language" defaultValue="roman_ur"><option value="roman_ur">Roman Urdu</option><option value="en">English</option></Select></Label>
          <Label>How many ads to make<Input name="count" type="number" min={1} max={20} defaultValue={3} /></Label>
          <Label>Offer, only if it is real<Input name="offer" maxLength={120} placeholder="Free delivery over Rs 2,500" /></Label><Label>Button text<Input name="cta" maxLength={60} placeholder="Link par tap karke order karein" /></Label>
          <div className="sm:col-span-2"><Button disabled={!st.caps.operate}>Write the first draft</Button><p className="mt-3 text-xs text-muted">The draft follows your creative framework: stop, hold, persuade, convert. It makes no health promise and invents no proof. Square brackets mark facts that you have to fill in.</p></div></form></Panel>
      </div>
    </>
  );
}

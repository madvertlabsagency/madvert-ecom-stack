import { notFound } from 'next/navigation';
import { requireLens, read } from '@/modules/lens/context';
import { competitorAds } from '@/modules/lens/queries';
import { briefChecks, STAGE_LABEL, type Plan } from '@/modules/lens/briefs';
import { flat } from '@/modules/lens/metrics';
import { AWARENESS, clock, nice } from '@/modules/lens/rules';
import { ANGLE_OPTIONS, FORMATS } from '@/modules/lens/playbook';
import { COMPLIANCE_ITEMS } from '@/modules/growth/operations';
import { Flash, Status } from '@/components/growth/ui';
import { Button, Input, Label, Select, Textarea } from '@/components/ui';
import { CopyText, Media, PrintButton, ShareButton } from '@/components/lens/client';
import { mediaOf, Panel, PrintHead, Title } from '@/components/lens/ui';
import { decideBriefAction, saveBriefAction, startProductionAction } from '../../actions';

export const metadata = { title: 'Brief' };
interface Body { script?: string | null; shot_list?: string[]; creator_requirements?: string | null; references?: string[]; copy?: string[]; plan?: Plan }
export default async function Brief({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params, sp = flat(await searchParams), st = await requireLens();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await read(st, async (tx) => {
    const [b] = await tx`select * from growth.briefs where id = ${id} and brand_id = ${st.brand.id}`;
    if (!b) return null;
    const body = b.body as Body, p = body.plan, ins = p?.inspiration ?? null, [row] = ins ? await tx`select competitor_id, transcript from lens.competitor_ads where id = ${ins} and brand_id = ${st.brand.id}` : [];
    return { b, body, p, checks: await briefChecks(tx, st.brand.id, { script: body.script ?? '', text: [b.title, ...(b.hooks as string[]), body.script, b.offer, p?.proof, p?.objection, p?.primary, ...(p?.headlines ?? []), ...(p?.scenes ?? [])].filter(Boolean).join('\n'), inspiration: ins }),
      ad: row ? (await competitorAds(tx, st.brand.id, st.lens.winner_days, row.competitor_id)).find((a) => a.id === ins) : undefined, lines: (row?.transcript ?? []) as { s: number; t: string }[], tasks: await tx<{ id: string; title: string; stage: string }[]>`select id, title, stage from growth.production_tasks where brief_id = ${id} order by created_at` };
  });
  if (!d) notFound();
  const { b, body, p } = d, hooks = b.hooks as string[], edit = st.caps.operate, video = b.format !== 'static' && b.format !== 'carousel', lock = !edit;
  const F = ({ n, l, v, rows, hint, wide }: { n: string; l: string; v: string | number | null | undefined; rows?: number; hint?: string; wide?: boolean }) => <Label className={wide ? 'sm:col-span-2' : undefined} hint={hint}>{l}{rows ? <Textarea name={n} rows={rows} defaultValue={v ?? ''} readOnly={lock} className="!min-h-0 leading-relaxed" /> : <Input name={n} defaultValue={v ?? ''} readOnly={lock} />}</Label>;
  const sheet = [`${b.code} ${b.title}`, `For: ${p?.customer ?? b.persona ?? ''}`, `Ads to make: ${p?.count ?? 1}`, `Concept: ${p?.concept ?? ''}`, `\nHOOKS\n${hooks.map((h, i) => `${i + 1}. ${h}`).join('\n')}`, `\nSCRIPT\n${body.script ?? ''}`, `\nSCENES\n${(p?.scenes ?? body.shot_list ?? []).join('\n')}`, `\nSTYLE\n${p?.style ?? ''}`, `\nFOOTAGE\n${(p?.footage ?? []).join('\n')}`, `\nADS MANAGER TEXT\n${p?.primary ?? (body.copy ?? []).join('\n\n')}`].join('\n');
  return (
    <>
      <PrintHead project={st.brand.name} period={b.code} />
      <Title eyebrow={`Brief ${b.code}`} title={b.title} actions={<><CopyText value={sheet} label="Copy whole brief" /><ShareButton /><PrintButton /></>}><span className="inline-flex items-center gap-2"><Status s={b.status} />{p ? `${p.count} ads to make${p.due ? `, due ${p.due}` : ''}${p.owner ? `, ${p.owner}` : ''}.` : ''}</span></Title>
      <Flash sp={sp} />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_21rem]">
        <form action={saveBriefAction} className="min-w-0"><input type="hidden" name="id" value={id} />
          <Panel title="The idea"><div className="grid gap-4 sm:grid-cols-2"><F n="title" l="Title" v={b.title} wide /><F n="product" l="Product" v={p?.product ?? b.product_sku} /><F n="market" l="Market" v={p?.market || 'Pakistan'} />
            <Label>Message<Select name="angle" defaultValue={b.angle ?? 'other'}>{[...new Set([...(b.angle ? [b.angle as string] : []), ...ANGLE_OPTIONS])].map((k) => <option key={k} value={k}>{k === 'other' ? 'General' : nice(k)}</option>)}</Select></Label><Label>Awareness level<Select name="awareness" defaultValue={b.awareness_stage in AWARENESS ? b.awareness_stage : 'problem_aware'}>{Object.entries(AWARENESS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>
            <F n="customer" l="Who it is for" v={p?.customer ?? b.persona} rows={2} wide /><F n="insight" l="Customer insight" v={p?.insight} rows={2} wide /><F n="concept" l="Core concept" v={p?.concept ?? b.objective} rows={2} wide /><F n="hypothesis" l="Why we believe it" v={p?.hypothesis} rows={2} wide /></div></Panel>
          <Panel title="Hooks" note="Each ad tests one opening. Spoken hooks on the left, what the viewer sees on the right, one per line."><div className="grid gap-4 lg:grid-cols-2"><F n="hooks" l="Spoken or written hooks" v={hooks.join('\n')} rows={8} /><F n="visualHooks" l="Visual hooks and text on screen" v={p?.visualHooks.join('\n')} rows={8} /></div></Panel>
          <Panel title={video ? 'Script and scenes' : 'Text and layout'} action={<CopyText value={body.script ?? ''} label="Copy script" />}><div className="grid gap-4"><F n="script" l="Full script" v={body.script} rows={11} /><F n="scenes" l="Scene by scene" v={(p?.scenes ?? body.shot_list ?? []).join('\n')} rows={video ? 8 : 4} /></div></Panel>
          <Panel title="Persuasion"><div className="grid gap-4 sm:grid-cols-2"><F n="proof" l="Proof we really hold" v={p?.proof} rows={3} /><F n="objection" l="Objection and answer" v={p?.objection} rows={3} /><F n="offer" l="Offer" v={b.offer} /><F n="cta" l="Button text" v={b.cta} /></div></Panel>
          <Panel title="Production"><div className="grid gap-4 sm:grid-cols-2"><Label>Format<Select name="format" defaultValue={b.format ?? 'ugc_video'}>{[...new Set([...(b.format ? [b.format as string] : []), ...Object.keys(FORMATS)])].map((k) => <option key={k} value={k}>{FORMATS[k]?.label ?? nice(k)}</option>)}</Select></Label><Label>Language<Select name="language" defaultValue={['roman_ur', 'en', 'ur'].includes(b.language) ? b.language : 'en'}><option value="roman_ur">Roman Urdu</option><option value="en">English</option><option value="ur">Urdu</option></Select></Label>
            <Label>How many ads<Input name="count" type="number" min={1} max={50} defaultValue={p?.count ?? 3} readOnly={lock} /></Label><Label>Length in seconds<Input name="seconds" type="number" min={0} max={600} defaultValue={p?.seconds ?? 30} readOnly={lock} /></Label><Label>Due date<Input name="due" type="date" defaultValue={p?.due ?? ''} readOnly={lock} /></Label><F n="owner" l="Who makes it" v={p?.owner} />
            <F n="model" l="Person or model in the ad" v={p?.model ?? body.creator_requirements} wide /><F n="style" l="Editing and art direction" v={p?.style} rows={3} wide /><F n="footage" l="Footage and assets to collect" v={p?.footage.join('\n')} rows={5} /><F n="links" l="Inspiration links, one per line" v={(p?.links ?? body.references ?? []).filter((x) => x.startsWith('https://')).join('\n')} rows={5} /><F n="prompts" l="Image or video prompts, if you use AI" v={p?.prompts} rows={3} wide /></div></Panel>
          <Panel title="Ads Manager"><div className="grid gap-4"><F n="primary" l="Primary text versions" v={p?.primary ?? (body.copy ?? []).join('\n\n---\n\n')} rows={9} /><F n="headlines" l="Headlines, one per line" v={p?.headlines.join('\n')} rows={3} /></div></Panel>
          <Panel title="Test plan"><div className="grid gap-4"><F n="why" l="Why it could work" v={p?.why} rows={2} /><F n="testing" l="What we are testing" v={p?.testing} rows={2} /><F n="metrics" l="How we judge it" v={p?.metrics} rows={2} /></div></Panel>
          {edit && <div className="sticky bottom-3 z-10 flex justify-center print:hidden"><Button className="shadow-xl">Save brief</Button></div>}
        </form>
        <aside className="min-w-0 xl:sticky xl:top-20 print:hidden">
          {d.ad && <Panel title="Inspiration" note={`${d.ad.competitor}, ran ${d.ad.days} days`}>{mediaOf(d.ad).video ? <video controls playsInline preload="metadata" poster={mediaOf(d.ad).img ?? undefined} src={mediaOf(d.ad).video!} className="aspect-[4/5] w-full rounded-xl bg-black object-contain" /> : <Media {...mediaOf(d.ad)} alt={d.ad.headline ?? 'Ad'} fit="contain" className="aspect-[4/5] rounded-xl" />}{d.lines.length > 0 && <details className="mt-3 text-xs"><summary className="cursor-pointer font-bold">Their script, for structure only</summary><ol className="mt-2 grid max-h-64 gap-1 overflow-y-auto">{d.lines.map((l, i) => <li key={i}><b>{clock(l.s)}</b> {l.t}</li>)}</ol></details>}<a className="lens-pill mt-3" href={`/lens/ads/${d.ad.id}`}>Open the ad</a></Panel>}
          <Panel title="Before approval">{d.checks.length ? <ul className="mb-4 grid gap-2 text-sm">{d.checks.map((c) => <li key={c} className="rounded-xl bg-amber-100 p-2.5 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100">{c}</li>)}</ul> : <p className="mb-4 text-sm">No open brackets and no risky wording found.</p>}
            {['draft', 'rejected'].includes(b.status) && edit && <form action={decideBriefAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="decision" value="submit" /><Button variant="outline" className="w-full">Send for approval</Button></form>}
            {['draft', 'in_review'].includes(b.status) && st.caps.approve && <form action={decideBriefAction} className="mt-3 border-t border-line pt-3"><input type="hidden" name="id" value={id} /><p className="mb-2 text-xs font-bold">A person checks each point</p><div className="grid gap-1.5">{COMPLIANCE_ITEMS.map(([k, l]) => <label key={k} className="flex gap-2 text-xs"><input type="checkbox" name="check" value={k} className="mt-0.5 shrink-0" />{l}</label>)}</div><div className="mt-3 flex gap-2"><Button name="decision" value="approve" className="flex-1">Approve</Button><Button name="decision" value="reject" variant="outline">Send back</Button></div></form>}
            {['approved', 'in_production'].includes(b.status) && d.tasks.length < (p?.count ?? 1) && edit && <form action={startProductionAction}><input type="hidden" name="id" value={id} /><Button className="w-full">{d.tasks.length ? 'Add the missing ads' : 'Start production'}</Button></form>}</Panel>
          {d.tasks.length > 0 && <Panel title="Ads in production" action={<a className="lens-pill" href={`/lens/production?brief=${id}`}>Open</a>}><ul className="grid gap-2 text-sm">{d.tasks.map((t) => <li key={t.id} className="flex items-start justify-between gap-2"><span className="line-clamp-2">{t.title}</span><span className="lens-tag shrink-0">{STAGE_LABEL[t.stage as keyof typeof STAGE_LABEL]}</span></li>)}</ul></Panel>}
        </aside>
      </div>
    </>
  );
}

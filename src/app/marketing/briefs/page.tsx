import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { templateBrief } from '@/modules/growth/operations';
import { Button, Input, Label, Notice, PageHeader, Select, Textarea } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { createBriefAction, reviewBriefAction, tasksFromBriefAction } from '../actions';

export const metadata = { title: 'Briefs & UGC scripts' };
export default async function Briefs({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const d = await read(staff, async (tx) => ({
    briefs: await tx`select b.*, (select count(*) from growth.production_tasks t where t.brief_id = b.id)::int as tasks from growth.briefs b where b.brand_id = ${staff.brand.id} order by b.created_at desc`,
    skus: (await tx`select distinct product_sku from growth.creatives where brand_id = ${staff.brand.id} and product_sku is not null union select distinct product_sku from growth.campaigns where brand_id = ${staff.brand.id} and product_sku is not null`).map((r) => r.product_sku as string),
    tpl: sp.tpl ? await templateBrief(tx, staff.brand.id, { productSku: sp.sku || null, format: sp.format || 'ugc_video', objective: sp.objective || 'Acquire new customers at or below break-even CPA' }) : null,
  }));
  const t = d.tpl;
  return (
    <>
      <PageHeader title="Briefs & UGC scripts" description="A brief turns a hypothesis into production work. Templates are filled from what the brand already knows: winning hooks, angles, validated objections and personas. AI drafts are optional and always reviewed." />
      <Flash sp={sp} />
      <Section title="Start from a template" description="No AI needed. Fills hooks from approved creatives with at least 10 orders and the top objections from Research.">
        <form className="flex flex-wrap items-end gap-3 p-5"><input type="hidden" name="tpl" value="1" />
          <Label>Product<Select name="sku" defaultValue={sp.sku ?? ''}><option value="">Brand-level</option>{d.skus.map((s) => <option key={s}>{s}</option>)}</Select></Label>
          <Label>Format<Select name="format" defaultValue={sp.format ?? 'ugc_video'}>{['ugc_video', 'static', 'demo_video', 'carousel', 'educational', 'testimonial'].map((f) => <option key={f} value={f}>{f.replace('_', ' ')}</option>)}</Select></Label>
          <Label>Objective<Input name="objective" defaultValue={sp.objective ?? 'Acquire new customers at or below break-even CPA'} className="w-80" /></Label>
          <Button variant="outline">Fill the form below</Button></form>
      </Section>
      <Section title="New brief" id="new">
        {t && <Notice tone="info">Filled from the template. Edit anything; the persona is marked if it is still a hypothesis.</Notice>}
        <form action={createBriefAction} className="grid gap-3 p-5 md:grid-cols-2">
          <input type="hidden" name="source" value={t ? 'template' : 'manual'} />
          <Label>Title<Input name="title" required defaultValue={t?.title} /></Label>
          <Label>Product SKU<Input name="productSku" defaultValue={t?.productSku ?? ''} /></Label>
          <Label>Market<Input name="market" defaultValue="PK" maxLength={2} /></Label>
          <Label>Language<Select name="language"><option value="en">English</option><option value="ur">Urdu</option><option value="roman_ur">Roman Urdu</option><option value="ar">Arabic</option></Select></Label>
          <Label>Persona<Input name="persona" defaultValue={t?.persona ?? ''} /></Label><Label>Angle<Input name="angle" defaultValue={t?.angle ?? ''} /></Label>
          <Label>Format<Input name="format" defaultValue={t?.format ?? ''} /></Label><Label>Offer<Input name="offer" /></Label>
          <Label>CTA<Input name="cta" defaultValue={t?.cta ?? 'Shop now'} /></Label><Label>Objective<Input name="objective" defaultValue={t?.objective ?? ''} /></Label>
          <Label>Hooks (one per line)<Textarea name="hooks" defaultValue={t?.hooks.join('\n')} /></Label>
          <Label>Script<Textarea name="script" defaultValue={t?.script} className="min-h-32" /></Label>
          <Label>Shot list (one per line)<Textarea name="shotList" defaultValue={t?.shotList.join('\n')} /></Label>
          <Label>Ad copy / talking points (one per line)<Textarea name="copy" defaultValue={t?.copy.join('\n')} /></Label>
          <Label>Creator requirements<Textarea name="creatorRequirements" defaultValue={t?.creatorRequirements} /></Label>
          <Label>References (links, one per line)<Textarea name="references" /></Label>
          <p className="text-xs text-muted md:col-span-2">Compliance: no medical, therapeutic or guaranteed claims, no before/after health comparisons, no invented testimonials. Text with emails or phone numbers is refused.</p>
          <div><Button disabled={!staff.caps.operate}>Create brief</Button></div>
        </form>
      </Section>
      <Section title={`Briefs (${d.briefs.length})`}>
        <div className="divide-y divide-line">{d.briefs.map((b) => {
          const body = (b.body ?? {}) as { script?: string; shot_list?: string[]; copy?: string[]; creator_requirements?: string };
          return (
            <details key={b.id} open={sp.open === b.id} className="px-5 py-3">
              <summary className="cursor-pointer text-sm"><b>{b.code}</b> {b.title} <Status s={b.status} /> <span className="text-xs text-muted">{b.product_sku ?? ''} · {b.language} · {b.source}{b.tasks ? ` · ${b.tasks} tasks` : ''}</span></summary>
              <div className="mt-3 grid gap-4 text-sm md:grid-cols-2">
                <div><p className="text-xs font-semibold text-muted">Persona</p><p>{b.persona ?? '—'}</p><p className="mt-2 text-xs font-semibold text-muted">Angle · Objective</p><p>{b.angle ?? '—'} · {b.objective ?? '—'}</p>
                  <p className="mt-2 text-xs font-semibold text-muted">Hooks</p><ul className="list-disc pl-5">{(b.hooks as string[]).map((h, i) => <li key={i}>{h}</li>)}</ul></div>
                <div><p className="text-xs font-semibold text-muted">Script</p><pre className="whitespace-pre-wrap font-sans">{body.script ?? '—'}</pre>
                  {body.shot_list?.length ? <><p className="mt-2 text-xs font-semibold text-muted">Shots</p><ul className="list-disc pl-5">{body.shot_list.map((x, i) => <li key={i}>{x}</li>)}</ul></> : null}</div>
              </div>
              <form className="mt-3 flex flex-wrap gap-2"><input type="hidden" name="id" value={b.id} />
                {b.status === 'draft' && <Button size="sm" variant="outline" formAction={reviewBriefAction} name="decision" value="submit">Send for review</Button>}
                {['draft', 'in_review'].includes(b.status) && <><Button size="sm" formAction={reviewBriefAction} name="decision" value="approve" disabled={!staff.caps.approve}>Approve</Button><Button size="sm" variant="ghost" formAction={reviewBriefAction} name="decision" value="reject" disabled={!staff.caps.approve}>Reject</Button></>}
                {b.status === 'approved' && !b.tasks && <Button size="sm" formAction={tasksFromBriefAction}>Create production tasks</Button>}
              </form>
            </details>);
        })}</div>
      </Section>
    </>
  );
}

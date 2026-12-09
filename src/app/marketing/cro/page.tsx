/* eslint-disable @typescript-eslint/no-explicit-any */
import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { croScore } from '@/modules/growth/metrics';
import { Button, Input, Label, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, Help, Section, Status } from '@/components/growth/ui';
import { createCroAction, croStatusAction } from '../actions';

type CroItem = { [k: string]: any; score: number; status: string; id: string };
export const metadata = { title: 'CRO backlog' };
const NEXT: Record<string, string[]> = { proposed: ['approved', 'rejected'], approved: ['in_development', 'rejected'], in_development: ['testing', 'done'], testing: ['done'], done: [], rejected: ['proposed'] };
export default async function Cro({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const items = (await read(staff, (tx) => tx`select * from growth.cro_items where brand_id = ${staff.brand.id} order by created_at desc`))
    .map((c) => Object.assign({}, c, { score: croScore({ impact: c.impact, evidence: c.evidence_strength, confidence: c.confidence, effort: c.effort, risk: c.risk }) }) as CroItem).sort((a, b) => Number(['done', 'rejected'].includes(a.status)) - Number(['done', 'rejected'].includes(b.status)) || b.score - a.score);
  const scale = (n: string, l: string) => <Label>{l}<Select name={n} defaultValue="3">{[1, 2, 3, 4, 5].map((v) => <option key={v}>{v}</option>)}</Select></Label>;
  return (
    <>
      <PageHeader title="CRO backlog" description="Website improvements ranked by impact, evidence, confidence, effort and risk. Approving an item generates an implementation ticket for the theme repository; changes go to a feature branch and an unpublished theme, never straight to the live store." />
      <Flash sp={sp} />
      <Help><p>Score = impact × evidence × confidence, divided by effort and risk, on 1–5 scales, normalised to 0–100. It ranks work; it does not predict revenue.</p></Help>
      <Section title={`${items.length} items`}>
        <div className="divide-y divide-line">{items.map((c) => (
          <details key={c.id} className="px-5 py-3">
            <summary className="cursor-pointer text-sm"><span className="mr-2 inline-block w-10 text-right font-extrabold tabular-nums">{c.score}</span><b>{c.code}</b> {c.title} <Status s={c.status} /> <span className="text-xs text-muted">{c.page} · {c.area} · {c.source}</span></summary>
            <div className="mt-2 grid gap-3 pl-12 text-sm md:grid-cols-3">
              <div><p className="text-xs font-semibold text-muted">Problem</p><p>{c.problem ?? '—'}</p></div><div><p className="text-xs font-semibold text-muted">Evidence</p><p>{c.evidence ?? '—'}</p></div><div><p className="text-xs font-semibold text-muted">Recommendation</p><p>{c.recommendation ?? '—'}</p></div>
              <p className="text-xs text-muted md:col-span-3">Impact {c.impact} · evidence {c.evidence_strength} · confidence {c.confidence} · effort {c.effort} · risk {c.risk}</p>
              {c.ticket && <pre className="whitespace-pre-wrap rounded-lg bg-canvas p-3 text-xs md:col-span-3">{c.ticket}</pre>}
              <form action={croStatusAction} className="flex gap-1 md:col-span-3"><input type="hidden" name="id" value={c.id} />{NEXT[c.status]!.map((n) => <Button key={n} size="sm" variant="outline" name="status" value={n} disabled={n === 'approved' ? !staff.caps.approve : !staff.caps.operate}>{n.replace('_', ' ')}</Button>)}</form>
            </div>
          </details>))}</div>
      </Section>
      <Section title="Add an item" id="new">
        <form action={createCroAction} className="grid gap-3 p-5 md:grid-cols-5">
          <Label className="md:col-span-2">Title<Input name="title" required /></Label><Label>Page<Input name="page" required placeholder="/products/..." /></Label>
          <Label>Area<Select name="area">{['product_page', 'collection', 'cart', 'checkout', 'homepage', 'navigation', 'speed', 'trust', 'offer', 'mobile', 'landing_page'].map((a) => <option key={a} value={a}>{a.replace('_', ' ')}</option>)}</Select></Label><div />
          <Label className="md:col-span-5">Problem<Textarea name="problem" className="min-h-16" /></Label><Label className="md:col-span-5">Evidence (data, recordings, feedback)<Textarea name="evidence" className="min-h-16" /></Label><Label className="md:col-span-5">Recommendation<Textarea name="recommendation" className="min-h-16" /></Label>
          {scale('impact', 'Impact')}{scale('evidenceStrength', 'Evidence')}{scale('confidence', 'Confidence')}{scale('effort', 'Effort')}{scale('risk', 'Risk')}
          <div><Button disabled={!staff.caps.operate}>Add</Button></div>
        </form>
      </Section>
    </>
  );
}

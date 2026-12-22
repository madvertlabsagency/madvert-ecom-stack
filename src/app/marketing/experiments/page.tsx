import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { Button, Input, Label, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { createExperimentAction } from '../actions';

export const metadata = { title: 'Testing lab' };
const KINDS = ['creative', 'landing_page', 'pricing', 'bundle', 'shipping_offer', 'checkout', 'email', 'influencer', 'positioning', 'offer'];
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export default async function Experiments({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const d = await read(staff, async (tx) => ({
    list: await tx`select e.id, e.code, e.title, e.kind, e.test_variable, e.design, e.status, e.result, e.primary_metric, e.start_on::text, e.end_on::text, e.hypothesis, e.learning, (select count(*) from growth.experiment_variants v where v.experiment_id = e.id)::int as variants from growth.experiments e where e.brand_id = ${staff.brand.id} order by e.status = 'running' desc, e.created_at desc`,
    creatives: await tx`select id, code, name from growth.creatives where brand_id = ${staff.brand.id} and approval_status <> 'rejected' order by code desc`,
  }));
  const learned = d.list.filter((e) => e.learning);
  return (
    <>
      <PageHeader title="Testing lab" description="Creative tests and growth experiments with a hypothesis, one variable, a primary metric, guardrails and a minimum sample. Results come from the statistics: a winner is declared only when the difference is significant." />
      <Flash sp={sp} />
      <Section title="Experiments">
        <Table><thead><tr><Th>Experiment</Th><Th>Type</Th><Th>Status</Th><Th>Result</Th><Th>Metric</Th><Th>Dates</Th></tr></thead>
          <tbody>{d.list.map((e) => <tr key={e.id}><Td><a className="font-semibold text-electric" href={`/marketing/experiments/${e.id}`}>{e.code}</a> {e.title}<div className="max-w-xl text-[11px] text-muted">{e.hypothesis}</div></Td>
            <Td className="text-xs">{nice(e.kind)}{e.test_variable ? ` · ${e.test_variable}` : ''}{e.design === 'observational' && <div className="text-amber-700">observational</div>}</Td><Td><Status s={e.status} /></Td><Td><Status s={e.result} /></Td><Td className="text-xs uppercase">{e.primary_metric}</Td><Td className="whitespace-nowrap text-xs">{e.start_on ?? '—'} → {e.end_on ?? '—'}</Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Learning library" description="What the brand has learned. Feeds briefs and Madvert Intelligence.">
        <ul className="divide-y divide-line">{learned.map((e) => <li key={e.id} className="px-5 py-3 text-sm"><b>{e.code}</b> {e.title} <Status s={e.result} /><p className="mt-1 whitespace-pre-line text-xs text-muted">{e.learning}</p></li>)}
          {learned.length === 0 && <li className="px-5 py-6 text-center text-xs text-muted">No concluded experiments yet.</li>}</ul>
      </Section>
      <Section title="New experiment" id="new" description="Test one variable at a time. The first variant is the control.">
        <form action={createExperimentAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label className="md:col-span-2">Title<Input name="title" required /></Label>
          <Label>Type<Select name="kind">{KINDS.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</Select></Label>
          <Label>Variable tested<Select name="testVariable"><option value="">—</option>{['hook', 'angle', 'format', 'creator', 'offer', 'cta', 'thumbnail', 'video_length', 'landing_page', 'price', 'bundle', 'shipping'].map((v) => <option key={v} value={v}>{nice(v)}</option>)}</Select></Label>
          <Label className="md:col-span-4">Hypothesis (if we change X for Y, Z will improve because…)<Textarea name="hypothesis" required className="min-h-16" /></Label>
          <Label>Primary metric<Select name="primaryMetric">{['cvr', 'ctr', 'hook_rate', 'cpa', 'roas', 'aov', 'contribution'].map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}</Select></Label>
          <Label>Design<Select name="design"><option value="controlled">Controlled (A/B split)</option><option value="observational">Observational (before/after)</option></Select></Label>
          <Label>Min conversions per variant<Input name="minConversions" defaultValue="30" inputMode="numeric" /></Label>
          <Label>Budget ({staff.settings.currency})<Input name="budget" inputMode="decimal" /></Label>
          <Label>Product SKU<Input name="productSku" /></Label><Label>Start<Input name="startOn" type="date" /></Label><Label>End<Input name="endOn" type="date" /></Label><Label>Guardrails<Input name="guardrails" placeholder="Stop if CPA > break-even for 3 days" /></Label>
          <Label>Baseline<Input name="baseline" /></Label><Label>Proposed change<Input name="proposedChange" /></Label><Label className="md:col-span-2">Expected impact<Input name="expectedImpact" /></Label>
          {[0, 1, 2, 3].map((i) => <div key={i} className="grid gap-1"><Label>{i === 0 ? 'Control' : `Variant ${String.fromCharCode(65 + i)}`}<Input name={`v${i}`} required={i < 2} placeholder={i === 0 ? 'Current version' : ''} /></Label>
            <Select name={`v${i}c`} className="h-8 text-xs"><option value="">No creative</option>{d.creatives.map((c) => <option key={c.id} value={c.id}>{c.code} {String(c.name).slice(0, 28)}</option>)}</Select></div>)}
          <div className="md:col-span-4"><Button disabled={!staff.caps.operate}>Create experiment</Button></div>
        </form>
      </Section>
    </>
  );
}

import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { PLAN_FIELDS } from '@/modules/growth/operations';
import { Button, Input, Label, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, Money, MoneyNotice, Section, Status } from '@/components/growth/ui';
import { createPlanAction } from '../actions';

export const metadata = { title: 'Plans & launches' };
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export default async function Plans({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const plans = await read(staff, (tx) => tx`select p.id, p.kind, p.title, p.status, p.launch_stage, p.product_sku, p.market, p.budget_minor::bigint as budget, p.period_start::text, p.period_end::text,
      (select count(*) from growth.plan_items i where i.plan_id = p.id)::int as items, (select count(*) from growth.plan_items i where i.plan_id = p.id and i.status = 'done')::int as done
    from growth.plans p where p.brand_id = ${staff.brand.id} order by p.created_at desc`);
  return (
    <>
      <PageHeader title="Plans, launches & market expansion" description="Growth plans (annual to weekly), product launches with a readiness checklist tied to Supply stock, and market-entry plans. Each plan has owners, tasks and measurement." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <Section title="Plans">
        <Table><thead><tr><Th>Plan</Th><Th>Type</Th><Th>Status</Th><Th>Period</Th><Th className="text-right">Budget</Th><Th className="text-right">Tasks</Th></tr></thead>
          <tbody>{plans.map((p) => <tr key={p.id}><Td><a className="font-semibold text-electric" href={`/marketing/plans/${p.id}`}>{p.title}</a><div className="text-[11px] text-muted">{p.product_sku ?? ''} {p.market ?? ''}</div></Td><Td className="text-xs">{nice(p.kind)}{p.launch_stage && <div className="text-muted">stage: {nice(p.launch_stage)}</div>}</Td><Td><Status s={p.status} /></Td>
            <Td className="text-xs">{p.period_start ?? '—'} → {p.period_end ?? '—'}</Td><Td className="text-right"><Money v={p.budget === null ? null : Number(p.budget)} cur={cur} hide={hide} /></Td><Td className="text-right text-xs">{p.done}/{p.items}</Td></tr>)}</tbody></Table>
      </Section>
      <Section title="New plan" id="new" description="Fill what you know; every field is optional except the title.">
        <form action={createPlanAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label className="md:col-span-2">Title<Input name="title" required /></Label>
          <Label>Type<Select name="kind">{['monthly', 'quarterly', 'annual', 'weekly', 'launch', 'market_entry', 'seasonal', 'campaign'].map((k) => <option key={k} value={k}>{nice(k)}</option>)}</Select></Label>
          <Label>Budget ({cur})<Input name="budget" inputMode="decimal" /></Label>
          <Label>Start<Input name="periodStart" type="date" /></Label><Label>End<Input name="periodEnd" type="date" /></Label><Label>Product SKU<Input name="productSku" /></Label><Label>Market<Input name="market" maxLength={2} placeholder="PK" /></Label>
          {PLAN_FIELDS.map((f) => <Label key={f} className="md:col-span-2">{nice(f)}<Textarea name={`b_${f}`} className="min-h-14" /></Label>)}
          <div><Button disabled={!staff.caps.operate}>Create plan</Button></div>
        </form>
      </Section>
    </>
  );
}

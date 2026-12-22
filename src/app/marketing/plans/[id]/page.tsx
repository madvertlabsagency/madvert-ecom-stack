import { notFound } from 'next/navigation';
import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { stockBySku } from '@/modules/growth/engine';
import { LAUNCH_CHECKS, LAUNCH_STAGES } from '@/modules/growth/operations';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td } from '@/components/ui';
import { Flash, KV, Money, MoneyNotice, Section, Status } from '@/components/growth/ui';
import { launchStageAction, planItemAction, planItemStatusAction } from '../../actions';

export const metadata = { title: 'Plan' };
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export default async function PlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const d = await read(staff, async (tx) => {
    const [p] = await tx`select *, period_start::text as period_start, period_end::text as period_end from growth.plans where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!p) return null;
    const items = await tx`select id, title, owner, due_on::text, status from growth.plan_items where plan_id = ${id} order by due_on nulls last`;
    const stock = p.product_sku ? (await stockBySku(tx, staff.brand.id, staff.today)).get(String(p.product_sku).toUpperCase()) ?? null : null;
    return { p, items, stock };
  });
  if (!d) notFound();
  const { p } = d;
  const body = (p.body ?? {}) as Record<string, unknown>;
  const ready = (p.readiness ?? {}) as Record<string, boolean>;
  return (
    <>
      <PageHeader title={p.title} description={`${nice(p.kind)} · ${p.period_start ?? '?'} → ${p.period_end ?? '?'} · ${p.market ?? ''} ${p.product_sku ?? ''}`} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2"><Section title="Plan">
          <div className="px-5 py-3"><KV k="Status" v={<Status s={p.status} />} /><KV k="Budget" v={<Money v={p.budget_minor === null ? null : Number(p.budget_minor)} cur={cur} hide={hide} />} />
            {Object.entries(body).map(([k, v]) => <div key={k} className="border-b border-line py-2 text-sm last:border-0"><p className="text-xs font-semibold text-muted">{nice(k)}</p><p className="whitespace-pre-line">{Array.isArray(v) ? v.join(', ') : String(v)}</p></div>)}</div>
        </Section></div>
        <Section title="Tasks">
          <Table><tbody>{d.items.map((i) => <tr key={i.id}><Td className="text-sm">{i.title}<div className="text-[11px] text-muted">{i.owner ?? ''} {i.due_on ? `· ${i.due_on}` : ''}</div></Td>
            <Td><form action={planItemStatusAction} className="flex gap-1"><input type="hidden" name="id" value={i.id} /><input type="hidden" name="planId" value={id} /><Select name="status" defaultValue={i.status} className="h-7 w-24 text-[11px]">{['todo', 'doing', 'done', 'blocked'].map((s) => <option key={s}>{s}</option>)}</Select><Button size="sm" variant="ghost" className="h-7">✓</Button></form></Td></tr>)}</tbody></Table>
          <form action={planItemAction} className="grid gap-2 border-t border-line p-4"><input type="hidden" name="planId" value={id} /><Input name="title" placeholder="New task" required /><div className="flex gap-2"><Input name="owner" placeholder="Owner" /><Input name="dueOn" type="date" /></div><Button size="sm" variant="outline" disabled={!staff.caps.operate}>Add task</Button></form>
        </Section>
      </div>
      {p.kind === 'launch' && <Section title={`Launch stage: ${nice(p.launch_stage ?? 'research')}`} description="Moving to launch or later needs every checklist item confirmed and sellable stock in Madvert Supply.">
        {d.stock ? <Notice tone={d.stock.item.available > 0 ? 'ok' : 'bad'}>Supply: {d.stock.item.available} units available, {d.stock.coverDays === null ? 'no sales rate yet' : `${Math.floor(d.stock.coverDays)} days of cover`}{d.stock.nextArrival ? `, next arrival ${d.stock.nextArrival.date}` : ''}.</Notice> : <Notice tone="warn">No Supply record for {p.product_sku ?? 'this product'}.</Notice>}
        <div className="px-5 pb-2"><ol className="flex flex-wrap gap-1 text-[11px]">{LAUNCH_STAGES.map((s) => <li key={s} className={`rounded-full px-2 py-0.5 ${s === p.launch_stage ? 'bg-electric font-bold text-navy' : LAUNCH_STAGES.indexOf(s) < LAUNCH_STAGES.indexOf(p.launch_stage ?? 'research') ? 'bg-emerald-100 text-emerald-800' : 'bg-canvas text-muted'}`}>{nice(s)}</li>)}</ol></div>
        <form action={launchStageAction} className="grid gap-2 p-5 md:grid-cols-2"><input type="hidden" name="planId" value={id} />
          {LAUNCH_CHECKS.map(([k, l]) => <label key={k} className="flex items-start gap-2 text-sm"><input type="checkbox" name={`c_${k}`} defaultChecked={Boolean(ready[k])} className="mt-1" />{l}</label>)}
          <div className="flex items-end gap-2 md:col-span-2"><Label>Move to<Select name="stage" defaultValue={p.launch_stage ?? 'research'}>{LAUNCH_STAGES.map((s) => <option key={s} value={s}>{nice(s)}</option>)}</Select></Label><Button disabled={!staff.caps.approve}>Save</Button></div>
        </form>
      </Section>}
    </>
  );
}

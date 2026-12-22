import { requireResearch, read } from '@/modules/research/context';
import { DEV_CHECKS, DEV_STAGES } from '@/modules/research/operations';
import { Button, Empty, PageHeader, Table, Td, Th, Select, Input } from '@/components/ui';
import { Flash, Section, human, F, S, Grid, CanNot, Fictional, Check , dt } from '@/components/research/ui';
import { createDevProjectAction, launchPackageAction, moveDevProjectAction } from '../actions';

export const metadata = { title: 'Development pipeline' };
type P = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const GATED = new Set(['approved', 'pre_launch', 'launched']);

export default async function Development({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const view = ['board', 'table', 'timeline'].includes(sp.view ?? '') ? sp.view! : 'board';
  const d = await read(staff, async (tx) => ({
    rows: await tx`select p.*, o.code as opp_code, o.name as opp_name, o.stage as opp_stage, (select max(created_at)::date::text from research.dev_events e where e.project_id = p.id) as moved
      from research.dev_projects p left join research.opportunities o on o.id = p.opportunity_id where p.brand_id = ${staff.brand.id} order by p.due_on nulls last, p.code`,
    opps: await tx`select id, code, name from research.opportunities where brand_id = ${staff.brand.id} and stage <> 'rejected' order by code`,
  }));
  const overdue = (p: P) => p.due_on && dt(p.due_on) < staff.today && !['launched', 'cancelled'].includes(p.stage);
  const done = (p: P) => DEV_CHECKS.filter(([k]) => (p.checklist as Record<string, boolean>)[k]).length;
  const mover = (p: P) => staff.caps.operate && !['launched', 'cancelled'].includes(p.stage) && (
    <details className="mt-2"><summary className="cursor-pointer text-[11px] font-semibold text-electric">Move / checklist</summary>
      <form action={moveDevProjectAction} className="mt-2 space-y-1"><input type="hidden" name="id" value={p.id} />
        {DEV_CHECKS.map(([k, l]) => <Check key={k} name={`c_${k}`} label={l} defaultChecked={(p.checklist as Record<string, boolean>)[k]} />)}
        <Select name="to" defaultValue={p.stage} className="h-8 text-xs">{[...DEV_STAGES, 'cancelled'].map((s) => <option key={s} value={s} disabled={GATED.has(s) && !staff.caps.approve}>{human(s)}</option>)}</Select>
        <Input name="note" placeholder="Note" className="h-8 text-xs" /><Button size="sm" className="w-full">Save</Button></form>
      {['approved', 'pre_launch'].includes(p.stage) && staff.caps.approve && <form action={launchPackageAction} className="mt-1"><input type="hidden" name="id" value={p.id} /><Button size="sm" variant="accent" className="w-full">Send launch package</Button></form>}
    </details>);
  const card = (p: P) => (
    <div key={p.id} className={`rounded-lg border bg-surface p-2.5 ${overdue(p) ? 'border-red-300' : 'border-line'}`}>
      <p className="text-[11px] text-muted">{p.code} <Fictional on={p.is_fictional} /></p><p className="text-sm font-semibold leading-snug">{p.title}</p>
      {p.opp_code && <a href={`/research/opportunities/${p.opportunity_id}`} className="text-[11px] text-electric">{p.opp_code} · {human(p.opp_stage)}</a>}
      <p className="text-[11px] text-muted">{p.owner ?? 'No owner'} · due {p.due_on ? dt(p.due_on) : '—'}{overdue(p) && <b className="text-red-600"> overdue</b>} · {done(p)}/{DEV_CHECKS.length}</p>
      {mover(p)}
    </div>);
  const dates = d.rows.filter((p) => p.due_on).map((p) => dt(p.due_on));
  const start = [staff.today, ...dates].sort()[0]!, end = [staff.today, ...dates].sort().at(-1)!;
  const span = Math.max(1, (Date.parse(end) - Date.parse(start)) / 864e5);
  const pos = (iso: string) => `${Math.round(((Date.parse(iso) - Date.parse(start)) / 864e5 / span) * 100)}%`;
  return (
    <>
      <PageHeader title="Product development pipeline" description="Backlog → research → validation → sourcing → samples → testing → finalization → approved → pre-launch → launched. Approval needs the checklist and an approved opportunity; the launch package goes to Marketing and Supply as handoffs."
        actions={<div className="flex gap-1">{['board', 'table', 'timeline'].map((v) => <a key={v} href={`/research/development?view=${v}`} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${v === view ? 'border-electric bg-electric text-navy' : 'border-line bg-surface'}`}>{human(v)}</a>)}</div>} />
      <Flash sp={sp} />
      {view === 'board' && (
        <div className="flex gap-3 overflow-x-auto pb-4">{[...DEV_STAGES, 'cancelled'].map((s) => { const items = d.rows.filter((p) => p.stage === s); return (
          <div key={s} className="w-56 shrink-0 rounded-xl border border-line bg-canvas"><div className="flex justify-between border-b border-line px-3 py-2 text-xs font-bold"><span>{human(s)}</span><span className="text-muted">{items.length}</span></div>
            <div className="space-y-2 p-2">{items.map(card)}{!items.length && <p className="py-3 text-center text-[11px] text-muted">Empty</p>}</div></div>); })}</div>)}
      {view === 'table' && (
        <Section title={`${d.rows.length} projects`}>{d.rows.length === 0 ? <Empty title="No projects" /> : (
          <Table><thead><tr><Th>Code</Th><Th>Project</Th><Th>Opportunity</Th><Th>Stage</Th><Th>Owner</Th><Th>Due</Th><Th>Checklist</Th><Th>Last moved</Th></tr></thead><tbody>
            {d.rows.map((p) => <tr key={p.id}><Td className="text-xs">{p.code}</Td><Td className="font-semibold">{p.title}</Td><Td className="text-xs">{p.opp_code ?? '—'}</Td><Td className="text-xs">{human(p.stage)}</Td><Td className="text-xs">{p.owner ?? '—'}</Td>
              <Td className={`text-xs ${overdue(p) ? 'font-bold text-red-600' : ''}`}>{p.due_on ? dt(p.due_on) : '—'}</Td><Td className="text-xs">{done(p)}/{DEV_CHECKS.length}</Td><Td className="text-xs text-muted">{p.moved ?? '—'}</Td></tr>)}
          </tbody></Table>)}</Section>)}
      {view === 'timeline' && (
        <Section title="Timeline" description={`Due dates from ${start} to ${end}. The blue line is today.`}>
          <div className="space-y-2 p-5">{d.rows.filter((p) => p.due_on).map((p) => (
            <div key={p.id} className="grid grid-cols-[220px_1fr] items-center gap-3 text-xs"><span className="truncate font-semibold">{p.code} {p.title}</span>
              <div className="relative h-5 rounded bg-canvas"><div className="absolute top-0 h-5 w-0.5 bg-electric" style={{ left: pos(staff.today) }} />
                <div className={`absolute top-0.5 h-4 w-4 -translate-x-1/2 rounded-full ${overdue(p) ? 'bg-red-600' : 'bg-navy dark:bg-cyan'}`} style={{ left: pos(dt(p.due_on)) }} title={`${human(p.stage)} · due ${dt(p.due_on)}`} /></div></div>))}
            {!d.rows.some((p) => p.due_on) && <Empty title="No due dates set" />}</div>
        </Section>)}
      <Section id="new" title="New development project">
        {!staff.caps.operate ? <CanNot what="create projects" /> : (
          <form action={createDevProjectAction}><Grid cols={4}><F label="Title" name="title" required /><S label="Opportunity" name="opportunityId" options={[['', '—'], ...d.opps.map((o) => [o.id, `${o.code} ${o.name}`] as [string, string])]} />
            <F label="Owner" name="owner" /><F label="Due on" name="dueOn" type="date" /></Grid><div className="border-t border-line px-5 py-4"><Button size="sm">Add to backlog</Button></div></form>)}
      </Section>
    </>
  );
}

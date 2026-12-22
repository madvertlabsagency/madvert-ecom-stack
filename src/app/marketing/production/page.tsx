import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { PIPELINE } from '@/modules/growth/operations';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { createTaskAction, moveTaskAction } from '../actions';

export const metadata = { title: 'Production pipeline' };
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export default async function Production({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const d = await read(staff, async (tx) => ({
    tasks: await tx`select t.*, t.due_on::text as due_on, b.code as brief_code, c.code as creative_code, c.approval_status from growth.production_tasks t left join growth.briefs b on b.id = t.brief_id left join growth.creatives c on c.id = t.creative_id where t.brand_id = ${staff.brand.id} order by t.due_on nulls last, t.created_at`,
    creatives: await tx`select id, code, name from growth.creatives where brand_id = ${staff.brand.id} order by code desc limit 100`,
  }));
  const view = sp.view === 'calendar' ? 'calendar' : 'board';
  const due = (t: Record<string, unknown>) => (t.due_on as string | null);
  return (
    <>
      <PageHeader title="Creative production pipeline" description="Idea → research → brief → script → recording → editing → review → approved → ready to test → live → analyzed. A task with a creative can only reach testing or live after that creative passes compliance review." actions={<nav className="flex gap-1 text-xs font-semibold"><a href="?view=board" className={`rounded-md border border-line px-2.5 py-1 ${view === 'board' ? 'bg-navy text-white' : ''}`}>Board</a><a href="?view=calendar" className={`rounded-md border border-line px-2.5 py-1 ${view === 'calendar' ? 'bg-navy text-white' : ''}`}>Calendar</a></nav>} />
      <Flash sp={sp} />
      {view === 'board' ? (
        <div className="mb-6 flex gap-3 overflow-x-auto pb-2">{PIPELINE.map((st) => {
          const list = d.tasks.filter((t) => t.stage === st);
          return (
            <div key={st} className="w-64 shrink-0 rounded-xl border border-line bg-canvas p-2">
              <p className="px-1 pb-2 text-[11px] font-bold uppercase tracking-wide text-muted">{nice(st)} ({list.length})</p>
              {list.map((t) => (
                <div key={t.id} className="mb-2 rounded-lg border border-line bg-surface p-2.5 text-xs">
                  <p className="font-semibold">{t.title}</p>
                  <p className="mt-1 text-muted">{t.assignee ?? 'Unassigned'}{due(t) ? ` · due ${due(t)}` : ''}{due(t) && due(t)! < staff.today && !['live', 'analyzed'].includes(t.stage) ? ' · overdue' : ''}</p>
                  {(t.brief_code || t.creative_code) && <p className="mt-1">{t.brief_code && <span className="mr-1 text-muted">{t.brief_code}</span>}{t.creative_code && <a className="text-electric" href={`/marketing/creatives/${t.creative_id}`}>{t.creative_code}</a>} {t.approval_status && t.approval_status !== 'approved' && <Status s={t.approval_status} />}</p>}
                  <form action={moveTaskAction} className="mt-2 grid gap-1"><input type="hidden" name="id" value={t.id} />
                    <div className="flex gap-1"><Select name="stage" defaultValue={PIPELINE[Math.min(PIPELINE.indexOf(st) + 1, PIPELINE.length - 1)]} className="h-7 text-[11px]">{PIPELINE.map((p) => <option key={p} value={p}>{nice(p)}</option>)}</Select><Button size="sm" variant="outline" className="h-7" disabled={!staff.caps.operate}>Move</Button></div>
                    {!t.creative_id && ['editing', 'review'].includes(st) && <Select name="creativeId" className="h-7 text-[11px]"><option value="">Link creative…</option>{d.creatives.map((c) => <option key={c.id} value={c.id}>{c.code} {String(c.name).slice(0, 24)}</option>)}</Select>}
                  </form>
                </div>))}
            </div>);
        })}</div>
      ) : (
        <Section title="By due date"><Table><thead><tr><Th>Due</Th><Th>Task</Th><Th>Stage</Th><Th>Owner</Th></tr></thead>
          <tbody>{d.tasks.filter((t) => due(t)).map((t) => <tr key={t.id}><Td className="whitespace-nowrap">{due(t)}{due(t)! < staff.today && !['live', 'analyzed'].includes(t.stage) && <span className="ml-1 text-xs text-red-600">overdue</span>}</Td><Td>{t.title}</Td><Td><Status s={t.stage} /></Td><Td className="text-xs">{t.assignee ?? '—'}</Td></tr>)}</tbody></Table></Section>
      )}
      <Section title="Add a task" id="new">
        <form action={createTaskAction} className="grid gap-3 p-5 sm:grid-cols-3 lg:grid-cols-6">
          <Label className="sm:col-span-2">Title<Input name="title" required /></Label>
          <Label>Stage<Select name="stage">{PIPELINE.slice(0, 6).map((p) => <option key={p} value={p}>{nice(p)}</option>)}</Select></Label>
          <Label>Assignee<Input name="assignee" /></Label><Label>Due<Input name="dueOn" type="date" /></Label><Label>Product<Input name="productSku" /></Label>
          <Label className="sm:col-span-5">Instructions<Input name="instructions" /></Label>
          <div className="flex items-end"><Button disabled={!staff.caps.operate}>Add</Button></div>
        </form>
      </Section>
    </>
  );
}

import { requireLens, read } from '@/modules/lens/context';
import { STAGE_LABEL } from '@/modules/lens/briefs';
import { flat, link } from '@/modules/lens/metrics';
import { Flash } from '@/components/growth/ui';
import { Button, Input, Label, Select } from '@/components/ui';
import { Nothing, short, Title } from '@/components/lens/ui';
import { taskAction } from '../actions';

export const metadata = { title: 'Production' };
type Stage = keyof typeof STAGE_LABEL;
const MAIN: Stage[] = ['script', 'design_recording', 'editing', 'review', 'approved', 'ready_to_test', 'live'];
export default async function Production({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = flat(await searchParams), st = await requireLens(), id = /^[0-9a-f-]{36}$/.test(sp.brief ?? '') ? sp.brief! : null, path = link('/lens/production', {}, { brief: id ?? undefined });
  const rows = await read(st, (tx) => tx<{ id: string; title: string; stage: Stage; assignee: string | null; due_on: string | null; brief_id: string | null; code: string | null; brief: string | null }[]>`select t.id, t.title, t.stage, t.assignee, t.due_on::text, t.brief_id, b.code, b.title as brief from growth.production_tasks t left join growth.briefs b on b.id = t.brief_id where t.brand_id = ${st.brand.id} and (${id}::uuid is null or t.brief_id = ${id}) order by t.due_on nulls last, t.created_at`);
  const stages = (Object.keys(STAGE_LABEL) as Stage[]).filter((s) => MAIN.includes(s) || rows.some((r) => r.stage === s));
  return (
    <>
      <Title eyebrow="Create" title="Production" actions={id && <a className="lens-pill" href="/lens/production">Show all briefs</a>}>Every ad your team is making, from script to live. Open a card to move it, give it to someone or set a date.</Title>
      <Flash sp={sp} />
      {!rows.length ? <Nothing title="No ad in production">Approve a brief and press Start production. Each ad gets its own card here. <a className="font-semibold text-electric" href="/lens/briefs">Open briefs</a></Nothing> : <div className="lens-kanban">{stages.map((s) => { const v = rows.filter((r) => r.stage === s); return <section key={s} aria-label={STAGE_LABEL[s]}><h2 className="mb-2.5 flex justify-between px-1 text-[13px] font-extrabold">{STAGE_LABEL[s]}<span className="text-muted">{v.length}</span></h2><div className="grid gap-2.5">{v.map((t) => { const late = t.due_on && t.due_on < st.today && !['live', 'analyzed', 'ready_to_test'].includes(t.stage); return <article key={t.id} className="lens-card p-3"><h3 className="line-clamp-3 text-[13px] font-bold leading-snug">{t.title}</h3><p className="mt-1.5 flex flex-wrap gap-1"><span className="lens-tag">{t.assignee ?? 'Nobody yet'}</span>{t.due_on && <span className={late ? 'lens-tier lens-tier-test' : 'lens-tag'}>{late ? 'Late: ' : ''}{short(t.due_on)}</span>}</p>{t.brief_id && <a href={`/lens/briefs/${t.brief_id}`} className="mt-1.5 block truncate text-xs font-semibold text-electric">{t.code} script and hooks</a>}
        {st.caps.operate && <details className="mt-2 border-t border-line pt-2"><summary className="cursor-pointer text-xs font-semibold text-muted">Move or assign</summary><form action={taskAction} className="mt-2 grid gap-2"><input type="hidden" name="id" value={t.id} /><input type="hidden" name="path" value={path} /><Label>Step<Select name="stage" defaultValue={t.stage}>{(Object.keys(STAGE_LABEL) as Stage[]).map((k) => <option key={k} value={k}>{STAGE_LABEL[k]}</option>)}</Select></Label><Label>Who<Input name="assignee" defaultValue={t.assignee ?? ''} /></Label><Label>Due<Input name="due" type="date" defaultValue={t.due_on ?? ''} /></Label><Button size="sm">Save</Button></form></details>}</article>; })}</div></section>; })}</div>}
    </>
  );
}

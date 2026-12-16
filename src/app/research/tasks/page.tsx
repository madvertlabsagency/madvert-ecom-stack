import { requireResearch, read } from '@/modules/research/context';
import { AGENTS, MAX_STEPS } from '@/modules/research/agents';
import { Button, Empty, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Ext, Status, KV , dt } from '@/components/research/ui';
import { cancelTaskAction, createTaskAction, queueTaskAction, runTasksNowAction } from '../actions';

export const maxDuration = 60;

export const metadata = { title: 'Research tasks' };
type Finding = { statement: string; source_url?: string | null; basis?: string | null };
const usd = (micros: number | string) => `$${(Number(micros) / 1e6).toFixed(4)}`;

export default async function Tasks({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const s = staff.settings;
  const d = await read(staff, async (tx) => ({
    rows: await tx`select t.*, o.code as opp_code from research.tasks t left join research.opportunities o on o.id = t.opportunity_id where t.brand_id = ${staff.brand.id} order by t.created_at desc limit 100`,
    opps: await tx`select id, code, name from research.opportunities where brand_id = ${staff.brand.id} and stage <> 'rejected' order by code`,
    comps: await tx`select id, name from research.competitors where brand_id = ${staff.brand.id} order by name`,
    month: (await tx`select coalesce(sum(cost_usd_micros), 0)::bigint as c from research.ai_usage where brand_id = ${staff.brand.id} and created_at >= date_trunc('month', now())`)[0]!,
  }));
  const sel = d.rows.find((t) => t.id === sp.task);
  const r = sel?.result as (Record<string, Finding[] | string | string[]> & { summary?: string }) | null;
  const list = (title: string, items: Finding[] | undefined, tone?: string) => items && items.length > 0 && (
    <div className="mb-4"><p className="mb-1 text-xs font-bold uppercase text-muted">{title}</p><ul className={`list-disc space-y-1 pl-5 text-sm ${tone ?? ''}`}>{items.map((x, i) => <li key={i}>{x.statement}{x.basis && <span className="text-xs text-muted"> · basis: {x.basis}</span>}{x.source_url && <> · <Ext href={x.source_url}>source</Ext></>}</li>)}</ul></div>);
  const keyOk = Boolean(process.env.ANTHROPIC_API_KEY);
  return (
    <>
      <PageHeader title="Research tasks (agents)" description={`Bounded research jobs with an objective, scope, allowed sources, deliverables, completion criteria and budgets. At most ${MAX_STEPS} model steps per task; a task can be cancelled at any time. Results separate verified facts (with a source retrieved in the run) from estimates, hypotheses and recommendations.`} />
      <Flash sp={sp} />
      {s.agent_provider === 'none' && <Notice tone="info">No execution provider is enabled, so new tasks are saved as research briefs for a person to carry out. An owner can enable the Anthropic API provider in <a className="font-semibold underline" href="/research/settings">settings</a>.</Notice>}
      {s.agent_provider === 'anthropic_api' && !keyOk && <Notice tone="warn">The Anthropic API provider is enabled, but ANTHROPIC_API_KEY is not configured on the server. Queued tasks wait until it is.</Notice>}
      {s.agent_provider === 'managed_agents' && <Notice tone="warn">Managed Agents execution is not built yet. Queued tasks will not run; switch to the Anthropic API provider.</Notice>}
      <div className="mb-6 grid gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface p-4 text-sm"><p className="text-xs text-muted">Provider</p><p className="font-bold">{human(s.agent_provider)}</p></div>
        <div className="rounded-xl border border-line bg-surface p-4 text-sm"><p className="text-xs text-muted">Per-task limits</p><p className="font-bold">{s.max_task_tokens.toLocaleString()} tokens · {s.max_task_searches} searches · {s.max_task_minutes} min</p></div>
        <div className="rounded-xl border border-line bg-surface p-4 text-sm"><p className="text-xs text-muted">AI cost this month</p><p className="font-bold">{usd(d.month.c)}</p></div>
        <div className="rounded-xl border border-line bg-surface p-4 text-sm"><p className="text-xs text-muted">Monthly AI budget</p><p className="font-bold">{s.ai_monthly_budget_cents ? `$${(Number(s.ai_monthly_budget_cents) / 100).toFixed(2)}` : 'Not set'}</p></div>
      </div>
      {sel && (
        <Section title={`${sel.code} · ${AGENTS[sel.agent as keyof typeof AGENTS]?.label}`} description={sel.objective} action={<a href="/research/tasks" className="text-xs text-electric">Close</a>}>
          <div className="grid gap-6 p-5 lg:grid-cols-3">
            <div>{[['Status', <Status key="s" s={sel.status === 'completed' ? 'completed' : sel.status === 'running' ? 'running' : ['failed', 'budget_exhausted', 'timed_out'].includes(sel.status) ? 'failed' : 'pending'} />], ['Detail', human(sel.status)], ['Progress', sel.progress ?? '—'],
              ['Steps', `${sel.steps} / ${MAX_STEPS}`], ['Tokens', `${sel.tokens_used.toLocaleString()} / ${sel.token_budget.toLocaleString()}`], ['Searches', `${sel.searches_used} / ${sel.search_budget}`], ['Cost', usd(sel.cost_usd_micros)],
              ['Time limit', `${sel.max_minutes} min`], ['Market', sel.market ?? '—'], ['Allowed sources', (sel.allowed_sources as string[]).join(', ') || 'Any public source'], ['Error', sel.error ?? '—']].map(([k, v]) => <KV key={String(k)} k={k} v={v} />)}</div>
            <div className="lg:col-span-2">{r ? <>
              <p className="mb-4 text-sm">{r.summary as string}</p>
              {list('Facts (source retrieved in this run)', r.facts as Finding[])}
              {list('Estimates', r.estimates as Finding[])}
              {list('Hypotheses', r.hypotheses as Finding[])}
              {list('Recommendations', r.recommendations as Finding[])}
              {list('Moved out of facts: the cited source was not retrieved in this run', r.unverified_facts as Finding[], 'text-amber-800')}
              {(r.open_questions as string[] | undefined)?.length ? <div className="mb-4"><p className="mb-1 text-xs font-bold uppercase text-muted">Open questions</p><ul className="list-disc pl-5 text-sm">{(r.open_questions as string[]).map((q, i) => <li key={i}>{q}</li>)}</ul></div> : null}
              <p className="text-[11px] text-muted">AI output is a suggestion. Nothing here was added to opportunities, competitors or evidence automatically; record what you verify.</p>
            </> : <Empty title="No findings yet" />}</div>
          </div>
        </Section>)}
      <Section title={`${d.rows.length} tasks`} action={staff.caps.operate && s.agent_provider === 'anthropic_api' && keyOk && d.rows.some((t) => ['queued', 'running'].includes(t.status)) ? <form action={runTasksNowAction}><Button size="sm" variant="outline">Run queued tasks now</Button></form> : undefined}>
        {d.rows.length === 0 ? <Empty title="No tasks yet" /> : (
          <Table><thead><tr><Th>Code</Th><Th>Agent</Th><Th>Objective</Th><Th>Status</Th><Th>Usage</Th><Th>Cost</Th><Th>Created</Th><Th /></tr></thead><tbody>
            {d.rows.map((t) => <tr key={t.id}><Td className="text-xs"><a className="text-electric" href={`/research/tasks?task=${t.id}`}>{t.code}</a></Td><Td className="text-xs">{AGENTS[t.agent as keyof typeof AGENTS]?.label}</Td><Td className="max-w-md text-xs">{t.objective}{t.opp_code && <span className="text-muted"> · {t.opp_code}</span>}</Td>
              <Td className="text-xs">{human(t.status)}<div className="max-w-48 text-[11px] text-muted">{t.progress}</div></Td><Td className="whitespace-nowrap text-xs">{t.steps} steps · {t.tokens_used.toLocaleString()} tok · {t.searches_used} search</Td><Td className="text-xs">{usd(t.cost_usd_micros)}</Td>
              <Td className="whitespace-nowrap text-xs text-muted">{new Date(t.created_at).toISOString().slice(0, 10)}</Td>
              <Td className="whitespace-nowrap">{staff.caps.operate && <div className="flex gap-1">
                {['draft', 'failed'].includes(t.status) && s.agent_provider !== 'none' && <form action={queueTaskAction}><input type="hidden" name="id" value={t.id} /><Button size="sm" variant="outline">Queue</Button></form>}
                {['draft', 'queued', 'running'].includes(t.status) && <form action={cancelTaskAction}><input type="hidden" name="id" value={t.id} /><Button size="sm" variant="ghost">Cancel</Button></form>}</div>}</Td></tr>)}
          </tbody></Table>)}
      </Section>
      <Section id="new" title="New research task" description="Write the objective as a question with an answer you can check. Budgets cannot exceed the brand limits.">
        {!staff.caps.operate ? <CanNot what="create tasks" /> : (
          <form action={createTaskAction}><Grid>
            <S label="Agent" name="agent" options={Object.entries(AGENTS).map(([k, a]) => [k, a.label] as [string, string])} /><F label="Target market" name="market" maxLength={2} placeholder="PK" />
            <S label="Opportunity" name="opportunityId" options={[['', '—'], ...d.opps.map((o) => [o.id, `${o.code} ${o.name}`] as [string, string])]} />
            <T label="Objective" name="objective" rows={2} required minLength={20} className="md:col-span-2" /><S label="Competitor" name="competitorId" options={[['', '—'], ...d.comps.map((c) => [c.id, c.name] as [string, string])]} />
            <T label="Scope" name="scope" rows={2} /><T label="Allowed sources (one per line; empty = any public source)" name="allowedSources" rows={2} /><T label="Deliverables" name="deliverables" rows={2} />
            <T label="Completion criteria" name="completionCriteria" rows={2} /><T label="Verification requirements" name="verification" rows={2} />
            <div className="grid grid-cols-3 gap-2"><F label="Minutes" name="maxMinutes" type="number" defaultValue={Math.min(15, s.max_task_minutes)} /><F label="Tokens" name="tokenBudget" type="number" defaultValue={Math.min(150000, s.max_task_tokens)} /><F label="Searches" name="searchBudget" type="number" defaultValue={Math.min(10, s.max_task_searches)} /></div>
          </Grid><div className="border-t border-line px-5 py-4"><Button size="sm">{s.agent_provider === 'none' ? 'Save research brief' : 'Create and queue'}</Button></div></form>)}
      </Section>
    </>
  );
}

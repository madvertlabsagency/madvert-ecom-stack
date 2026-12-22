import { requireResearch, read } from '@/modules/research/context';
import { COMPONENTS, PROFILES, resolveWeights } from '@/modules/research/scoring';
import { Button, Notice, PageHeader, Table, Td, Th, Input, Select } from '@/components/ui';
import { Flash, Section, human, F, S, Grid, CanNot, Check } from '@/components/research/ui';
import { grantRoleAction, resetDemoAction, revokeRoleAction, settingsAction } from '../actions';

export const metadata = { title: 'Settings' };
const ROLES: [string, string][] = [['research_manager', 'Research manager: research, approve stages, handoffs, feasibility'], ['researcher', 'Researcher: add and edit research'], ['compliance_reviewer', 'Compliance reviewer: review evidence and sign compliance'], ['analyst', 'Analyst: read only']];
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const s = staff.settings;
  const d = await read(staff, async (tx) => ({
    schedules: await tx`select job, cadence, last_run_at, last_result from research.schedules where brand_id = ${staff.brand.id} order by job`,
    grants: await tx`select g.user_id, g.role, p.email, p.full_name from research.role_grants g join core.profiles p on p.id = g.user_id where g.brand_id = ${staff.brand.id} order by p.email`,
  }));
  const w = resolveWeights(s.scoring_profile, s.scoring_weights);
  const can = staff.caps.configure;
  return (
    <>
      <PageHeader title="Research settings" description="Scoring profile and weights, AI and agent execution, budgets, schedules and permissions. Owners and admins of the brand have every Research permission." />
      <Flash sp={sp} />
      <form action={settingsAction}><input type="hidden" name="currentProfile" value={s.scoring_profile} />
        <Section title="Scoring" description="Pick a profile, then override any weight (0–50). Switching profile resets the weights to that profile's defaults. Weights are relative; changing them recalculates every opportunity and is audited.">
          <Grid cols={2}><S label="Profile" name="scoringProfile" options={Object.entries(PROFILES).map(([k, p]) => [k, p.label] as [string, string])} defaultValue={s.scoring_profile} disabled={!can} />
            <F label="Research is stale after (days)" name="staleAfterDays" type="number" defaultValue={s.stale_after_days} disabled={!can} /></Grid>
          <Table><thead><tr><Th>Criterion</Th><Th>Profile default</Th><Th>Weight in use</Th></tr></thead><tbody>
            {COMPONENTS.map((c) => <tr key={c.key}><Td className="text-xs">{c.label}{c.derived ? ' (derived)' : ''}{c.risk ? ' (risk gate)' : ''}</Td><Td className="text-xs">{PROFILES[s.scoring_profile]?.weights[c.key]}</Td>
              <Td><Input name={`w_${c.key}`} type="number" min="0" max="50" defaultValue={w[c.key]} className="w-24" disabled={!can} /></Td></tr>)}
          </tbody></Table>
        </Section>
        <Section title="AI and research agents" description="AI explains and summarises; it never calculates scores, certifies compliance or writes findings into the research without a person. Agent calls use the Anthropic API from the server only, with server-side model fallbacks for refusals.">
          <Grid cols={4}>
            <div className="flex items-end pb-2"><Check name="aiEnabled" label="AI features enabled" defaultChecked={s.ai_enabled} /></div>
            <F label="Monthly AI budget (USD)" name="aiBudgetUsd" defaultValue={s.ai_monthly_budget_cents ? (Number(s.ai_monthly_budget_cents) / 100).toFixed(2) : ''} disabled={!can} />
            <S label="Agent execution provider" name="agentProvider" options={[['none', 'None: tasks are briefs for people'], ['anthropic_api', 'Anthropic API (server worker)'], ['managed_agents', 'Claude Managed Agents (not built yet)']]} defaultValue={s.agent_provider} disabled={!can} />
            <div />
            <F label="Max tokens per task" name="maxTaskTokens" type="number" defaultValue={s.max_task_tokens} disabled={!can} /><F label="Max web searches per task" name="maxTaskSearches" type="number" defaultValue={s.max_task_searches} disabled={!can} />
            <F label="Max minutes per task" name="maxTaskMinutes" type="number" defaultValue={s.max_task_minutes} disabled={!can} />
          </Grid>
          {!process.env.ANTHROPIC_API_KEY && <p className="px-5 pb-4 text-xs text-muted">ANTHROPIC_API_KEY is not configured on the server, so no agent can run yet.</p>}
        </Section>
        <Section title="Schedules" description="Run by the research cron job. Watchlist snapshots fetch public homepages of watchlisted competitors (robots.txt respected).">
          <Table><thead><tr><Th>Job</Th><Th>Cadence</Th><Th>Last run</Th><Th>Result</Th></tr></thead><tbody>
            {d.schedules.map((j) => <tr key={j.job}><Td className="text-xs font-semibold">{human(j.job)}</Td><Td><Select name={`sch_${j.job}`} defaultValue={j.cadence} className="w-32" disabled={!can}>{['off', 'daily', 'weekly', 'monthly'].map((c) => <option key={c} value={c}>{human(c)}</option>)}</Select></Td>
              <Td className="text-xs">{j.last_run_at ? new Date(j.last_run_at).toISOString().slice(0, 16).replace('T', ' ') : 'Never'}</Td><Td className="text-xs">{j.last_result ?? '—'}</Td></tr>)}
          </tbody></Table>
        </Section>
        {can ? <div className="mb-6"><Button>Save settings</Button></div> : <CanNot what="change settings" />}
      </form>
      <Section title="Research roles" description="Grants apply to this brand only. Brand owners and admins already have every Research permission.">
        <Table><thead><tr><Th>Person</Th><Th>Role</Th><Th /></tr></thead><tbody>
          {d.grants.map((g) => <tr key={`${g.user_id}${g.role}`}><Td className="text-xs">{g.full_name ?? g.email}<div className="text-muted">{g.email}</div></Td><Td className="text-xs">{human(g.role)}</Td>
            <Td>{can && <form action={revokeRoleAction}><input type="hidden" name="userId" value={g.user_id} /><input type="hidden" name="role" value={g.role} /><Button size="sm" variant="ghost">Remove</Button></form>}</Td></tr>)}
          {d.grants.length === 0 && <tr><Td colSpan={3} className="text-xs text-muted">No Research roles granted yet.</Td></tr>}
        </tbody></Table>
        {can && <form action={grantRoleAction}><Grid cols={3}><F label="Member email" name="email" type="email" required /><S label="Role" name="role" options={ROLES} /><div className="flex items-end"><Button size="sm">Grant role</Button></div></Grid></form>}
      </Section>
      {s.is_demo && can && (
        <Section title="Demo workspace" description="Deletes and rebuilds all Research demo data in this demo brand. Other departments' demo data stays.">
          <form action={resetDemoAction} className="p-5"><Button variant="danger" size="sm">Rebuild demo research data</Button></form>
        </Section>)}
      <Notice tone="info">Google Sheets mirroring (“Research Master” workbook) and the conversational research assistant are not built yet. See docs/research/FEATURE_CHECKLIST.md.</Notice>
    </>
  );
}

import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Section } from '@/components/growth/ui';
import { emergencyStopAction, grantRoleAction, resetDemoAction, revokeRoleAction, settingsAction } from '../actions';

export const metadata = { title: 'Settings' };
const ROLES: [string, string][] = [['marketing_manager', 'Marketing manager: everything incl. approvals and money'], ['media_buyer', 'Media buyer: campaigns, proposals and money (no approvals)'], ['creative_strategist', 'Creative strategist: creatives, briefs, tests (no money)'], ['content_producer', 'Content producer: production tasks and content (no money)'], ['analyst', 'Analyst: read only']];
const m = (v: string | number | null) => (v === null || v === undefined ? '' : String(Number(v) / 100));
const pct = (bp: number) => String(bp / 100);
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const s = staff.settings;
  const grants = await read(staff, (tx) => tx`select g.user_id, g.role, p.email from growth.role_grants g join core.profiles p on p.id = g.user_id where g.brand_id = ${staff.brand.id} order by p.email`);
  const cfg = staff.caps.configure;
  return (
    <>
      <PageHeader title="Marketing settings & permissions" description={`Brand ${staff.brand.name}. Amounts in ${s.currency}.`} />
      <Flash sp={sp} />
      <Section title="Unit economics and targets" description="Used only where Profit or Track do not have the fact (for example a courier cost before the courier statement arrives). Product costs always come from Madvert Profit.">
        <Help><p>Advertising tax: the tax your bank/platform adds on top of ad spend (for example withholding or digital services tax on card payments). Payment fee: on prepaid orders. COD fee: courier&apos;s cash handling charge on collected cash.</p></Help>
        <form action={settingsAction} className="grid gap-3 p-5 sm:grid-cols-3 lg:grid-cols-6">
          <Label>Advertising tax %<Input name="adTaxPct" defaultValue={pct(s.ad_tax_bp)} /></Label><Label>Payment fee %<Input name="paymentFeePct" defaultValue={pct(s.payment_fee_bp)} /></Label><Label>COD fee %<Input name="codFeePct" defaultValue={pct(s.cod_fee_bp)} /></Label>
          <Label>Courier cost / order<Input name="courier" defaultValue={m(s.default_courier_cost_minor)} /></Label><Label>RTO cost / return<Input name="rto" defaultValue={m(s.default_rto_cost_minor)} /></Label><Label>Packaging / order<Input name="packaging" defaultValue={m(s.default_packaging_cost_minor)} /></Label>
          <Label>Damage rate on returns %<Input name="damagePct" defaultValue={pct(s.damage_rate_bp)} /></Label><Label hint="Only when Profit has no expenses yet">Monthly operating costs<Input name="monthlyOpex" defaultValue={m(s.monthly_opex_minor)} /></Label>
          <Label>Target CPA<Input name="targetCpa" defaultValue={m(s.target_cpa_minor)} /></Label><Label>Target ROAS<Input name="targetRoas" defaultValue={s.target_roas_bp ? String(s.target_roas_bp / 10000) : ''} /></Label>
          <Label>Monthly ad budget<Input name="monthlyBudget" defaultValue={m(s.monthly_ad_budget_minor)} /></Label><Label>Monthly revenue target<Input name="monthlyRevenueTarget" defaultValue={m(s.monthly_revenue_target_minor)} /></Label>
          <Label hint="Below this a campaign is 'insufficient data'">Min spend to judge<Input name="minSpend" defaultValue={m(s.min_spend_minor)} /></Label><Label>Min conversions<Input name="minConversions" defaultValue={s.min_conversions} /></Label><Label>Min days<Input name="minDays" defaultValue={s.min_days} /></Label>
          <Label className="flex-row items-center gap-2 sm:col-span-1"><input type="checkbox" name="aiEnabled" defaultChecked={s.ai_enabled} /> AI enabled</Label>
          <Label hint="Shared with Profit's AI">Monthly AI budget (USD)<Input name="aiBudgetUsd" defaultValue={s.ai_monthly_budget_cents === null ? '' : String(Number(s.ai_monthly_budget_cents) / 100)} /></Label>
          <Label>AI model<Input name="aiModel" defaultValue={s.ai_model ?? ''} placeholder="claude-opus-5-5" /></Label>
          <div className="flex items-end"><Button disabled={!cfg}>Save settings</Button></div>
        </form>
      </Section>
      <Section title="Safety" description="Live write operations to ad platforms are disabled in this build. Every change is a proposal a person approves and applies.">
        <div className="flex flex-wrap items-center gap-4 p-5">
          {s.emergency_stop ? <Notice tone="bad">Emergency stop is ON.</Notice> : <p className="text-sm">Emergency stop is off.</p>}
          <form action={emergencyStopAction}><input type="hidden" name="on" value={s.emergency_stop ? '0' : '1'} /><Button variant={s.emergency_stop ? 'outline' : 'danger'} disabled={!staff.caps.approve}>{s.emergency_stop ? 'Turn emergency stop off' : 'Emergency stop: block all spend increases'}</Button></form>
          <p className="text-xs text-muted">Live writes: {s.live_writes_enabled ? 'enabled' : 'disabled'} (requires a code change and a verified write-scoped token; see docs/marketing/MARKETING_AUTOMATIONS.md).</p>
        </div>
      </Section>
      <Section title="People and roles" description="Owners and admins have every permission. Finance role members can see money; Operations members can work but not approve. Grant marketing roles to others.">
        <Table><thead><tr><Th>Person</Th><Th>Role</Th><Th /></tr></thead>
          <tbody>{grants.map((g) => <tr key={g.user_id + g.role}><Td>{g.email}</Td><Td>{ROLES.find((r) => r[0] === g.role)?.[1] ?? g.role}</Td><Td><form action={revokeRoleAction}><input type="hidden" name="userId" value={g.user_id} /><input type="hidden" name="role" value={g.role} /><Button size="sm" variant="ghost" disabled={!cfg}>Remove</Button></form></Td></tr>)}
            {grants.length === 0 && <tr><Td colSpan={3} className="text-muted">No marketing roles granted yet.</Td></tr>}</tbody></Table>
        <form action={grantRoleAction} className="flex flex-wrap items-end gap-2 border-t border-line p-5"><Label>Email of a team member<Input name="email" type="email" required className="w-72" /></Label><Label>Role<Select name="role">{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label><Button disabled={!cfg}>Grant</Button></form>
      </Section>
      {s.is_demo && <Section title="Demo workspace" description="Rebuilds all marketing demo data for today (Profit and Supply demo data stay as they are).">
        <form action={resetDemoAction} className="p-5"><Button variant="outline" disabled={!cfg}>Rebuild demo marketing data</Button></form>
      </Section>}
    </>
  );
}

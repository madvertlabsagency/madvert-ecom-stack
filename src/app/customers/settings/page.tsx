import { requireEngage, read } from '@/modules/engage/context';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section } from '@/components/engage/ui';
import { grantRoleAction, resetDemoAction, revokeRoleAction, rulesAction, safetyAction } from '../actions';

export const metadata = { title: 'Settings & permissions' };
const ROLES: Record<string, string> = { crm_manager: 'CRM manager (merge, contacts, revenue)', support_lead: 'Support lead (approve refunds, close safety cases)', support_agent: 'Support agent (tickets, contacts)',
  retention_marketer: 'Retention marketer (segments, revenue)', influencer_manager: 'Influencer manager', analyst: 'Analyst (read + revenue)' };
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const R = staff.settings.rules;
  const grants = await read(staff, (tx) => tx`select g.user_id, g.role, p.email from engage.role_grants g join core.profiles p on p.id = g.user_id where g.brand_id = ${staff.brand.id} order by p.email`);
  const num = (name: string, label: string, v: number, hint?: string) => <div><Label hint={hint}>{label}</Label><Input name={name} type="number" step="any" defaultValue={v} /></div>;
  return (
    <>
      <PageHeader title="Settings & permissions" />
      <Flash sp={sp} />
      <Section title="Lifecycle, RFM and segment thresholds" description="Business rules, not facts. Saving recalculates every customer.">
        <form action={rulesAction} className="grid gap-3 p-5 md:grid-cols-4">
          {num('newCustomerDays', 'New customer window (days)', R.newCustomerDays)}
          {num('vipMinOrders', 'VIP: minimum orders', R.vipMinOrders)}
          {num('vipMinRevenue', `VIP: or lifetime revenue (${staff.settings.currency})`, R.vipMinRevenueMinor / 100)}
          {num('highValueMinRevenue', `High value from (${staff.settings.currency})`, R.highValueMinRevenueMinor / 100)}
          {num('atRiskFactor', 'At risk after × usual gap', R.atRiskFactor)}
          {num('atRiskMinDays', 'Never at risk before (days)', R.atRiskMinDays)}
          {num('inactiveDays', 'Inactive after (days)', R.inactiveDays)}
          {num('recentlyDeliveredDays', 'Recently delivered (days)', R.recentlyDeliveredDays)}
          {num('winbackMinDays', 'Win-back from (days)', R.winbackMinDays)}
          {num('winbackMaxDays', 'Win-back until (days)', R.winbackMaxDays)}
          {num('replenishWindowDays', 'Replenishment window (days)', R.replenishWindowDays)}
          {num('minIntervalSamples', 'Product interval needs gaps', R.minIntervalSamples, 'observed')}
          {num('opportunityConversionPct', 'Opportunity response (%)', R.opportunityConversionPct)}
          <div><Label hint="R5..R2 limits">Recency days</Label><Input name="rfmRecency" defaultValue={R.rfm.recencyDays.join(', ')} /></div>
          <div><Label hint="F2..F5 from">Frequency orders</Label><Input name="rfmFrequency" defaultValue={R.rfm.frequency.join(', ')} /></div>
          <div><Label hint="M2..M5 from">Monetary ({staff.settings.currency})</Label><Input name="rfmMonetary" defaultValue={R.rfm.monetaryMinor.map((x) => x / 100).join(', ')} /></div>
          <div className="md:col-span-4"><Button disabled={!staff.caps.configure}>Save thresholds</Button></div>
        </form>
      </Section>
      <Section title="Safety" description="External messaging is OFF and cannot be switched on here: it needs a verified provider, approved templates, consent checks and a live test (CONSENT_AND_MESSAGING.md).">
        <form action={safetyAction} className="space-y-3 p-5">
          <Notice tone="info">External messaging: <b>{staff.settings.messaging_enabled ? 'on' : 'off'}</b>.</Notice>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="stop" defaultChecked={staff.settings.automation_emergency_stop} /> Emergency stop: block every customer automation</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="ai" defaultChecked={staff.settings.ai_enabled} /> Allow AI assistance when it is built (Phase 5; uses the ERP’s shared AI budget)</label>
          <Button size="sm" disabled={!staff.caps.configure}>Save</Button>
        </form>
      </Section>
      <Section title="Engage roles" description="Owners and admins have every capability. Support staff see contact details and can work tickets; finance sees revenue; viewers see pseudonymous customer data only. Add roles for anyone else.">
        <Table><thead><tr><Th>Person</Th><Th>Role</Th><Th /></tr></thead>
          <tbody>{grants.map((g) => <tr key={g.user_id + g.role}><Td>{g.email}</Td><Td>{ROLES[g.role] ?? g.role}</Td><Td><form action={revokeRoleAction}><input type="hidden" name="userId" value={g.user_id} /><input type="hidden" name="role" value={g.role} /><Button size="sm" variant="ghost" disabled={!staff.caps.configure}>Remove</Button></form></Td></tr>)}
            {grants.length === 0 && <tr><Td colSpan={3} className="py-6 text-center text-xs text-muted">No extra roles.</Td></tr>}</tbody></Table>
        <form action={grantRoleAction} className="flex flex-wrap items-end gap-2 border-t border-line p-5">
          <div className="min-w-56 flex-1"><Label>Team member email</Label><Input name="email" type="email" required /></div>
          <div><Label>Role</Label><Select name="role">{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
          <Button size="sm" disabled={!staff.caps.configure}>Grant</Button>
        </form>
      </Section>
      {staff.settings.is_demo && <Section title="Demo workspace" description="Rebuild the fictional demo data from scratch.">
        <form action={resetDemoAction} className="p-5"><Button size="sm" variant="outline" disabled={!staff.caps.configure}>Reset demo data</Button></form>
      </Section>}
    </>
  );
}

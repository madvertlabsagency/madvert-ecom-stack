import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { campaigns, commandCenter } from '@/modules/growth/engine';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, Money, MoneyNotice, Pct, Section, Status } from '@/components/growth/ui';
import { decideProposalAction, proposeAction } from '../actions';

export const metadata = { title: 'Budget & approvals' };
const pretty = (o: unknown) => Object.entries((o ?? {}) as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${k.includes('budget') && typeof v === 'number' ? (v / 100).toLocaleString('en-US') : String(v)}`).join(' · ') || '—';

export default async function Approvals({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const d = await read(staff, async (tx) => ({
    proposals: await tx`select p.*, c.name as campaign, a.name as account, a.currency, a.max_daily_budget_minor::bigint as cap from growth.change_proposals p join growth.campaigns c on c.id = p.campaign_id join growth.ad_accounts a on a.id = p.ad_account_id where p.brand_id = ${staff.brand.id} order by p.status = 'pending' desc, p.status = 'approved' desc, p.created_at desc limit 60`,
    camps: await campaigns(tx, staff.brand.id),
    accounts: await tx`select id, name, provider, currency, status, max_daily_budget_minor::bigint as cap, writes_disabled from growth.ad_accounts where brand_id = ${staff.brand.id}`,
    mtd: (await commandCenter(tx, staff.brand.id, { from: `${staff.today.slice(0, 8)}01`, to: staff.today }, staff.today)).cur,
  }));
  const budget = staff.settings.monthly_ad_budget_minor === null ? null : Number(staff.settings.monthly_ad_budget_minor);
  const dom = Number(staff.today.slice(8, 10)), dim = new Date(Number(staff.today.slice(0, 4)), Number(staff.today.slice(5, 7)), 0).getDate();
  const pending = d.proposals.filter((p) => p.status === 'pending'), approved = d.proposals.filter((p) => p.status === 'approved');
  return (
    <>
      <PageHeader title="Budget & approvals" description="Every change to an ad account starts as a proposal with the current and proposed settings, the daily exposure and the reason. A person approves it, applies it in the ad platform, then marks it applied. Live writes to ad platforms are off." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      {staff.settings.emergency_stop ? <Notice tone="bad">Emergency stop is ON: spend increases cannot be approved. Turn it off in <a className="underline" href="/marketing/settings">Settings</a>.</Notice>
        : <Notice tone="info">Live write operations to ad platforms are disabled. Approved changes are applied by a person in Ads Manager. An emergency stop is in <a className="underline" href="/marketing/settings">Settings</a>.</Notice>}
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">Ad spend month to date</p><p className="text-xl font-extrabold"><Money v={d.mtd.adSpend} cur={cur} hide={hide} /></p></div>
        <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">Monthly budget</p><p className="text-xl font-extrabold">{budget === null ? <a className="text-sm text-electric" href="/marketing/settings">Set in Settings</a> : <Money v={budget} cur={cur} hide={hide} />}</p></div>
        <div className="rounded-xl border border-line bg-surface p-4"><p className="text-xs text-muted">Pace (spend ÷ budget so far)</p><p className="text-xl font-extrabold">{budget ? <Pct v={d.mtd.adSpend / (budget * dom / dim)} d={0} /> : '—'}</p></div>
      </div>

      <Section title={`Waiting for a decision (${pending.length})`}>
        <Table><thead><tr><Th>Campaign</Th><Th>Change</Th><Th>Current</Th><Th>Proposed</Th><Th className="text-right">Daily exposure</Th><Th>Reason</Th><Th>Decide</Th></tr></thead>
          <tbody>{pending.map((p) => (
            <tr key={p.id}><Td><a className="font-semibold text-electric" href={`/marketing/campaigns/${p.campaign_id}`}>{p.campaign}</a><div className="text-[11px] text-muted">{p.account} · {p.source}</div></Td><Td>{String(p.kind).replace(/_/g, ' ')}</Td>
              <Td className="text-xs">{pretty(p.current_config)}</Td><Td className="text-xs">{pretty(p.proposed_config)}</Td><Td className="text-right"><Money v={Number(p.daily_exposure_change_minor)} cur={p.currency} hide={hide} signed /></Td><Td className="max-w-72 text-xs">{p.reason}</Td>
              <Td><form action={decideProposalAction} className="grid gap-1"><input type="hidden" name="id" value={p.id} /><Input name="note" placeholder="Note (optional)" className="h-8 text-xs" />
                <div className="flex gap-1"><Button size="sm" name="decision" value="approve" disabled={!staff.caps.approve}>Approve</Button><Button size="sm" variant="outline" name="decision" value="reject" disabled={!staff.caps.approve}>Reject</Button></div></form></Td></tr>
          ))}{pending.length === 0 && <tr><Td colSpan={7} className="text-center text-muted">Nothing waiting.</Td></tr>}</tbody></Table>
      </Section>
      {approved.length > 0 && <Section title="Approved, to apply in the ad platform" description="Mark applied once the change is live in Ads Manager, so the record matches reality.">
        <Table><tbody>{approved.map((p) => <tr key={p.id}><Td>{p.campaign}</Td><Td>{String(p.kind).replace(/_/g, ' ')}: {pretty(p.proposed_config)}</Td><Td><form action={decideProposalAction} className="flex gap-1"><input type="hidden" name="id" value={p.id} /><Button size="sm" name="decision" value="executed" disabled={!staff.caps.approve}>Mark applied</Button><Button size="sm" variant="outline" name="decision" value="cancel">Cancel</Button></form></Td></tr>)}</tbody></Table>
      </Section>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Propose a change" id="new" description="Budgets in the ad account's currency. Above the account's maximum daily budget is refused.">
          <form action={proposeAction} className="grid gap-3 p-5">
            <Label>Campaign<Select name="campaignId" required>{d.camps.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.account_currency.trim()}{c.daily_budget_minor !== null ? `, now ${(c.daily_budget_minor / 100).toLocaleString('en-US')}/day` : ''})</option>)}</Select></Label>
            <Label>Change<Select name="kind"><option value="budget_change">Change daily budget</option><option value="pause">Pause</option><option value="duplicate">Duplicate into a test</option><option value="creative_replacement">Replace creative</option><option value="draft_campaign">Draft a new campaign</option></Select></Label>
            <Label>Proposed daily budget<Input name="budget" inputMode="decimal" /></Label>
            <Label>Reason and evidence<Textarea name="reason" required /></Label>
            <Label>Details (optional)<Input name="details" /></Label>
            <Button disabled={!staff.caps.operate}>Create proposal</Button>
          </form>
        </Section>
        <Section title="Account limits" description="Maximum daily budget any approved proposal may set (set in Integrations).">
          <Table><tbody>{d.accounts.map((a) => <tr key={a.id}><Td>{a.name}<div className="text-[11px] text-muted">{a.provider} · {a.currency}</div></Td><Td><Status s={a.status} /></Td><Td className="text-right">{a.cap === null ? <span className="text-xs text-muted">No cap</span> : <Money v={Number(a.cap)} cur={a.currency} hide={hide} />}</Td><Td className="text-xs text-muted">Writes {a.writes_disabled ? 'disabled' : 'enabled'}</Td></tr>)}</tbody></Table>
        </Section>
      </div>
      <Section title="History"><Table><tbody>{d.proposals.filter((p) => !['pending', 'approved'].includes(p.status)).map((p) => <tr key={p.id}><Td>{p.campaign}</Td><Td>{String(p.kind).replace(/_/g, ' ')}</Td><Td><Status s={p.status} /></Td><Td className="text-xs text-muted">{p.decision_note ?? p.execution_result ?? ''}</Td><Td className="text-xs text-muted">{new Date(p.created_at).toISOString().slice(0, 10)}</Td></tr>)}</tbody></Table></Section>
    </>
  );
}

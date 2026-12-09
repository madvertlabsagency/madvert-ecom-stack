import { redirect } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireStaff } from '@/core/auth';
import { todayIn } from '@/modules/profit/periods';
import { executiveSummary } from '@/modules/erp/executive';
import { ERP_MODULES } from '@/components/erp/modules';
import { Badge, Notice, PageHeader, Table, Td } from '@/components/ui';
import { Money, Section, Stat, StatusBadge } from '@/components/supply/ui';

export const metadata = { title: 'Executive Command Center' };
export default async function Executive() {
  const staff = await requireStaff();
  if (!staff.brand) redirect('/setup');
  const today = todayIn(staff.brand.timezone);
  const s = await asUser(staff.userId, (tx) => executiveSummary(tx, staff.brand!.id, staff.brand!.role, today));
  const cur = s.finance?.currency ?? staff.brand.currency;
  const approvals = [
    s.supply && s.supply.awaitingPoApproval > 0 && { label: `${s.supply.awaitingPoApproval} purchase order(s) awaiting approval`, href: '/supply/purchase-orders?status=approval_required' },
    s.supply && s.supply.damagePending > 0 && { label: `${s.supply.damagePending} damage record(s) to approve or reject`, href: '/supply/damage' },
    s.supply && s.supply.qcPending > 0 && { label: `${s.supply.qcPending} batch(es) awaiting quality inspection`, href: '/supply/quality' },
    s.supply && s.supply.financePending > 0 && { label: `${s.supply.financePending} Supply request(s) to send to Finance`, href: '/supply/finance' },
    s.finance && s.finance.pendingApprovals > 0 && { label: `${s.finance.pendingApprovals} finance document(s) awaiting approval in Profit`, href: '/profit/transactions' },
    s.logistics && s.logistics.openExceptions > 0 && { label: `${s.logistics.openExceptions} open delivery exception(s)`, href: '/exceptions' },
  ].filter(Boolean) as { label: string; href: string }[];
  return (
    <>
      <PageHeader title="Executive Command Center" description={`${staff.brand.organization_name} / ${staff.brand.name} · ${today}. Each figure comes from the department that owns it; click through for the detail.`} />
      {s.supply?.isDemo && <Notice tone="warn">This brand is the Supply demo workspace: supply figures are fictional.</Notice>}
      <h2 className="mb-2 text-sm font-bold">Finance (this month)</h2>
      {s.finance ? <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Net sales" value={<Money v={s.finance.netSales} cur={cur} />} href="/profit" hint={s.finance.provisional ? 'Provisional: some costs missing' : undefined} />
        <Stat label="Net profit" value={<Money v={s.finance.netProfit} cur={cur} />} href="/profit/reports?r=pnl" tone={s.finance.netProfit < 0 ? 'bad' : undefined} />
        <Stat label="Cash and bank" value={<Money v={s.finance.moneyAvailable} cur={cur} />} href="/profit/money" />
        <Stat label="We owe / owed to us" value={<><Money v={s.finance.moneyWeOwe} cur={cur} /> / <Money v={s.finance.moneyOwedToUs} cur={cur} /></>} href="/profit/owe" />
      </div> : <p className="mb-6 text-sm text-muted">{['owner', 'admin', 'finance'].includes(staff.brand.role) ? <>Books are not set up for this brand. <a className="text-electric" href="/profit/setup">Set up Finance</a>.</> : 'Finance figures are visible to owners, admins and finance staff.'}</p>}
      <h2 className="mb-2 text-sm font-bold">Supply chain</h2>
      {s.supply ? <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Inventory value (Supply, at cost)" value={<Money v={s.supply.inventoryValue} cur={cur} />} href="/supply" />
        <Stat label="Items at risk or to reorder" value={s.supply.atRisk.length} hint={s.supply.atRisk.slice(0, 4).map((r) => r.sku).join(', ') || 'None'} tone={s.supply.atRisk.some((r) => r.status !== 'reorder') ? 'bad' : s.supply.atRisk.length ? 'warn' : 'ok'} href="/supply/planning" />
        <Stat label="Inbound shipments" value={s.supply.shipmentsInTransit} hint={s.supply.delayed ? `${s.supply.delayed} delayed` : 'None delayed'} tone={s.supply.delayed ? 'warn' : undefined} href="/supply/shipments" />
        <Stat label="Awaiting inspection" value={s.supply.qcPending} href="/supply/quality" />
      </div> : <p className="mb-6 text-sm text-muted">Supply is not set up for this brand. <a className="text-electric" href="/supply/setup">Set up Supply</a>.</p>}
      <h2 className="mb-2 text-sm font-bold">Logistics</h2>
      {s.logistics && <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Customer shipments in progress" value={s.logistics.inTransit} href="/shipments" />
        <Stat label="Open delivery exceptions" value={s.logistics.openExceptions} tone={s.logistics.openExceptions ? 'warn' : undefined} href="/exceptions" />
        <Stat label="COD outstanding" value={<Money v={s.logistics.codOutstanding} cur={cur} />} href="/cod" />
        <Stat label="COD overdue" value={s.logistics.codOverdue} tone={s.logistics.codOverdue ? 'bad' : undefined} href="/cod?status=overdue" />
      </div>}
      <Section title="Approval center" id="approvals" description="Everything waiting for a decision, across departments. Approvals happen on each department's own page so its rules apply.">
        <Table><tbody>{approvals.map((a) => <tr key={a.href}><Td><a className="text-electric" href={a.href}>{a.label}</a></Td></tr>)}{approvals.length === 0 && <tr><Td className="text-muted">Nothing is waiting for approval.</Td></tr>}</tbody></Table>
      </Section>
      {s.supply && s.supply.atRisk.length > 0 && <Section title="Stock risks"><Table><tbody>{s.supply.atRisk.map((r) => <tr key={r.sku}><Td>{r.sku}</Td><Td><StatusBadge s={r.status} /></Td><Td>{r.stockoutDate ? `Runs out ${r.stockoutDate}` : ''}</Td></tr>)}</tbody></Table></Section>}
      <Section title="Departments" id="roadmap" description="One login, one database, one app. Planned departments are on the roadmap in docs/erp/MODULE_REGISTRY.md and are not shown as empty screens.">
        <Table><tbody>{ERP_MODULES.filter((m) => m.key !== 'executive').map((m) => <tr key={m.key}><Td className="font-semibold">{m.status === 'live' ? <a className="text-electric" href={m.href}>{m.label}</a> : m.label}</Td><Td>{m.status === 'live' ? <Badge tone="ok">Live</Badge> : <Badge>Planned</Badge>}</Td><Td className="text-xs text-muted">{m.alias ? `${m.alias} → ${m.href}` : ''}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

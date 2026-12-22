import { requireEngage, read } from '@/modules/engage/context';
import { dashboard, growthCac, loadFacts, segmentsWithCounts } from '@/modules/engage/queries';
import { addDays } from '@/modules/engage/metrics';
import { LinkButton, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, KV, LifecycleBadge, Money, MoneyNotice, Num, Pct, Section, Source, Status, Tile } from '@/components/engage/ui';
import { CustomerGrowthChart, RevenueSplitChart } from '@/components/engage/charts';

export const metadata = { title: 'Customer Command Center' };

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const cur = staff.settings.currency, hide = !staff.caps.finance, rules = staff.settings.rules;
  const days = ['7', '30', '90'].includes(sp.p ?? '') ? Number(sp.p) : 30;
  const from = addDays(staff.today, -(days - 1)), to = staff.today;
  const { d, segs, facts, cac, dupes, escalated } = await read(staff, async (tx) => {
    const facts = await loadFacts(tx, staff.brand.id, staff.today, rules);
    const d = await dashboard(tx, staff.brand.id, staff.today, from, to);
    return {
      d, facts, segs: await segmentsWithCounts(tx, staff.brand.id, facts, rules, d.ov.aovMinor),
      cac: hide ? null : await growthCac(tx, staff.brand.id, from, to, staff.today),
      dupes: Number((await tx`select count(*)::int as n from engage.merge_candidates where brand_id = ${staff.brand.id} and status = 'pending'`)[0]!.n),
      escalated: await tx`select id, code, subject, created_at from engage.tickets where brand_id = ${staff.brand.id} and status = 'escalated' order by created_at limit 5`,
    };
  });
  const ov = d.ov, seg = (k: string) => segs.find((s) => s.key === k);
  const inactiveVip = facts.filter((f) => f.isVip && (f.lifecycle === 'at_risk' || f.lifecycle === 'inactive')).length;
  const ltv = ov.customers ? Math.round(ov.lifetimeRevenueMinor / ov.customers) : null;
  const ltvCac = cac?.cacMinor && ltv ? ltv / cac.cacMinor : null;
  const priorities: { title: string; detail: string; href: string; tone: 'bad' | 'warn' | 'info' }[] = [];
  if (d.support.escalated) priorities.push({ title: `${d.support.escalated} escalated ticket(s) need a person`, detail: 'Possible health, safety or legal issues. Reply only after review; no reassurance about safety.', href: '/customers/tickets?status=escalated', tone: 'bad' });
  if (d.support.overdue) priorities.push({ title: `${d.support.overdue} ticket(s) past their resolution deadline`, detail: 'Oldest first on the ticket board.', href: '/customers/tickets?status=overdue', tone: 'bad' });
  if (d.support.awaitingFirstResponse) priorities.push({ title: `${d.support.awaitingFirstResponse} ticket(s) waiting for a first reply`, detail: 'First-response targets: urgent 2 h, high 8 h, normal 24 h.', href: '/customers/tickets?status=open', tone: 'warn' });
  if (inactiveVip) priorities.push({ title: `${inactiveVip} VIP customer(s) have gone quiet`, detail: 'Past their usual reorder interval. A personal check-in usually beats a discount.', href: '/customers/list?view=vip_lapsed', tone: 'warn' });
  if (seg('replenishment_due')?.size) priorities.push({ title: `${seg('replenishment_due')!.size} customer(s) near their usual reorder time`, detail: 'Based on each customer’s own observed interval, or the product’s median when there is enough data.', href: `/customers/segments/${seg('replenishment_due')!.id}`, tone: 'info' });
  if (seg('winback')?.size) priorities.push({ title: `${seg('winback')!.size} customer(s) eligible for an email win-back`, detail: `${seg('winback')!.excludedNoConsent} more match but have no email consent or opted out, so they are excluded.`, href: `/customers/segments/${seg('winback')!.id}`, tone: 'info' });
  if (dupes) priorities.push({ title: `${dupes} possible duplicate(s) to review`, detail: 'Shared email, phone or Shopify id. Never merged automatically.', href: '/customers/duplicates', tone: 'info' });

  return (
    <>
      <PageHeader title="Customer Command Center" description={`${staff.brand.name} · period ${from} to ${to} · ${cur}. Lifetime figures cover all orders Engage can see.`}
        actions={<div className="flex gap-1">{[7, 30, 90].map((n) => <LinkButton key={n} href={`/customers?p=${n}`} size="sm" variant={n === days ? 'default' : 'outline'}>{n} days</LinkButton>)}</div>} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      {d.ordersTotal === 0 && <Notice tone="warn">No orders linked to customers yet. <a className="font-semibold underline" href="/customers/integrations">Run the customer sync</a> to build profiles from the Shopify orders in Madvert Track.</Notice>}
      {d.orderSource === 'track' && <Notice tone="info">Live refunds are not available yet: Madvert Track logs Shopify refunds but does not store amounts, so revenue is before refunds. Cancelled and returned (RTO) orders are excluded.</Notice>}
      {d.otherCurrency > 0 && <Notice tone="info">{d.otherCurrency} order(s) are in another currency. They count as orders but are not added to {cur} revenue.</Notice>}
      <p className="mb-3 text-xs text-muted">Last customer sync: {d.sync.lastSyncAt ? new Date(d.sync.lastSyncAt).toLocaleString('en-GB', { timeZone: staff.brand.timezone }) : 'never'}{staff.settings.is_demo ? ' (demo data, never synchronised)' : ''}.</p>

      <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        <Tile label="Customers" value={<Num v={ov.customers} />} hint={`${ov.prospects} leads with no order`} href="/customers/list" />
        <Tile label={`New (${days} d)`} value={<Num v={ov.period.newCustomers} />} hint="First order in period" href="/customers/list?view=new" />
        <Tile label={`Returning (${days} d)`} value={<Num v={ov.period.returningCustomers} />} hint="Ordered again in period" href="/customers/list?view=returning" />
        <Tile label="Repeat purchase rate" value={<Pct v={ov.repeatRate} />} hint="2+ orders ÷ all buyers" tone={(ov.repeatRate ?? 1) < 0.2 ? 'warn' : undefined} />
        <Tile label="Average order value" value={<Money v={ov.aovMinor} cur={cur} hide={hide} />} hint="Excl. cancelled and RTO" />
        <Tile label="Orders per customer" value={ov.avgOrdersPerCustomer === null ? '—' : ov.avgOrdersPerCustomer.toFixed(2)} />
        <Tile label="Days between orders" value={<Num v={ov.avgDaysBetween} />} hint="Average observed gap" />
        <Tile label="Lifetime revenue" value={<Money v={ov.lifetimeRevenueMinor} cur={cur} hide={hide} />} hint="All customers" />
        <Tile label="Revenue per customer" value={<Money v={ltv} cur={cur} hide={hide} />} hint="Historical, not a forecast" />
        <Tile label="VIP customers" value={<Num v={ov.vip} />} href="/customers/list?view=vip" />
        <Tile label="At risk" value={<Num v={ov.lifecycle.at_risk} />} hint={`${d.highRisk} with risk score 50+`} href="/customers/list?view=lapsed" tone={ov.lifecycle.at_risk > ov.customers * 0.3 ? 'warn' : undefined} />
        <Tile label="Inactive" value={<Num v={ov.lifecycle.inactive} />} hint={`No order for ${rules.inactiveDays}+ days`} />
        <Tile label="Open tickets" value={<Num v={d.support.open} />} hint={`${d.support.escalated} escalated`} href="/customers/tickets" tone={d.support.escalated ? 'bad' : undefined} />
        <Tile label="First response" value={d.support.avgFirstResponseH === null ? '—' : `${d.support.avgFirstResponseH} h`} hint="Average" />
        <Tile label="Resolution time" value={d.support.avgResolutionH === null ? '—' : `${d.support.avgResolutionH} h`} hint="Average" />
        <Tile label="Satisfaction (CSAT)" value={d.support.csatAvg === null ? '—' : `${d.support.csatAvg}/5`} hint={`${d.support.csatResponses} responses`} />
        <Tile label="CAC (Madvert Growth)" value={cac?.available ? <Money v={cac.cacMinor} cur={cur} hide={hide} /> : '—'} hint={cac?.available ? 'Ad spend ÷ new customers, period' : hide ? 'Hidden for your role' : cac?.reason ?? ''} href="/marketing" />
        <Tile label="Revenue per customer ÷ CAC" value={ltvCac === null ? '—' : `${ltvCac.toFixed(1)}×`} hint={ltvCac === null ? 'Needs Growth spend data' : 'Historical revenue, not contribution'} />
      </div>
      <p className="mb-6 text-xs text-muted">Not shown yet, because the data does not exist in the ERP: email-attributed revenue, recovered checkouts, loyalty members, influencer sales (later phases, see the feature checklist). Lifetime <i>contribution</i> needs product costs per customer order from Madvert Profit and is not calculated yet.</p>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Section title="Today’s priorities" description="Deterministic rules, highest severity first. Nothing here is sent to customers.">
            <ul className="divide-y divide-line">{priorities.map((p) => (
              <li key={p.title} className="px-5 py-3 text-sm"><span className={`mr-2 inline-block h-2 w-2 rounded-full ${p.tone === 'bad' ? 'bg-red-500' : p.tone === 'warn' ? 'bg-amber-500' : 'bg-sky-500'}`} />
                <a href={p.href} className="font-semibold hover:text-electric">{p.title}</a><p className="mt-0.5 text-xs text-muted">{p.detail}</p></li>
            ))}{priorities.length === 0 && <li className="px-5 py-8 text-center text-xs text-muted">Nothing needs attention right now.</li>}</ul>
          </Section>
        </div>
        <Section title="Escalated" description="Oldest first.">
          <ul className="divide-y divide-line">{escalated.map((t) => <li key={t.id} className="px-5 py-3 text-sm"><a className="font-semibold hover:text-electric" href={`/customers/tickets/${t.id}`}>{t.code}</a> {t.subject}</li>)}
            {escalated.length === 0 && <li className="px-5 py-8 text-center text-xs text-muted">No escalated tickets.</li>}</ul>
        </Section>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Customer growth by month" description="Customers who placed a first order (new) or another order (returning) in each month.">
          <div className="p-4"><CustomerGrowthChart data={ov.monthly} /></div>
        </Section>
        <Section title="Revenue: new vs returning customers" description="Order revenue excluding cancelled and RTO orders, by month of order.">
          <div className="p-4">{hide ? <p className="py-8 text-center text-xs text-muted">Hidden for your role.</p> : <RevenueSplitChart data={ov.monthly} cur={cur} />}</div>
        </Section>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Section title="Customer health" description="Lifecycle stage of every customer (rules in Settings).">
          <div className="p-5">{(['new', 'returning', 'vip', 'at_risk', 'inactive', 'prospect'] as const).map((k) => <KV key={k} k={<LifecycleBadge v={k} />} v={<Num v={ov.lifecycle[k]} />} />)}</div>
        </Section>
        <Section title="Orders per customer" description="How many customers have bought once, twice and more.">
          <div className="p-5">{ov.orderCountDistribution.map((x) => <KV key={x.label} k={x.label} v={<><Num v={x.value} /> <span className="text-xs text-muted">({ov.customers ? Math.round((x.value / ov.customers) * 100) : 0}%)</span></>} />)}</div>
        </Section>
        <Section title={`Period revenue (${days} days)`} description="Store orders (actual), not provider attribution.">
          <div className="p-5">
            <KV k={<>From new customers <Source>Orders</Source></>} v={<Money v={ov.period.revenueNewMinor} cur={cur} hide={hide} />} />
            <KV k={<>From returning customers <Source>Orders</Source></>} v={<Money v={ov.period.revenueReturningMinor} cur={cur} hide={hide} />} />
            <KV k="Share from returning" v={<Pct v={ov.period.revenueNewMinor + ov.period.revenueReturningMinor ? ov.period.revenueReturningMinor / (ov.period.revenueNewMinor + ov.period.revenueReturningMinor) : null} />} />
            <KV k="Orders in period" v={<Num v={ov.period.orders} />} />
          </div>
        </Section>
      </div>

      <Section title="Segments at a glance" description={`Estimated opportunity = segment size × average order value × ${rules.opportunityConversionPct}% assumed response. An estimate to compare segments, not a forecast.`} action={<LinkButton href="/customers/segments" size="sm" variant="outline">All segments</LinkButton>}>
        <Table><thead><tr><Th>Segment</Th><Th className="text-right">Customers</Th><Th className="text-right">Lifetime revenue</Th><Th className="text-right">Est. opportunity</Th></tr></thead>
          <tbody>{segs.filter((s) => s.is_system).map((s) => (
            <tr key={s.id}><Td><a className="font-semibold hover:text-electric" href={`/customers/segments/${s.id}`}>{s.name}</a>{s.marketing_channel && <> <Status s={`${s.marketing_channel}_consent_only`} /></>}</Td>
              <Td className="text-right"><Num v={s.size} /></Td><Td className="text-right"><Money v={s.revenueMinor} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={s.opportunityMinor} cur={cur} hide={hide} /></Td></tr>
          ))}</tbody></Table>
      </Section>
      <Help>
        <p><b>Customer</b>: a person with at least one order that was not cancelled. Leads with no order are counted separately.</p>
        <p><b>Revenue</b>: order totals of orders not cancelled and not returned to origin, less refunds where known. In-transit COD orders are included until a courier returns them.</p>
        <p><b>Repeat purchase rate</b>: customers with two or more orders ÷ customers with at least one, over all time.</p>
        <p><b>CAC</b> comes from Madvert Growth (ad spend ÷ new customers in the same period). Revenue per customer ÷ CAC compares historical revenue, not profit.</p>
      </Help>
    </>
  );
}

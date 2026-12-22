import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { dashboard, calendar, replenishmentPlan } from '@/modules/supply/insight';
import { Badge, LinkButton, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Money, Qty, Section, Stat, StatusBadge } from '@/components/supply/ui';
import { ValueBars, SpendBars } from '@/components/supply/charts';
import { QUICK_ACTIONS } from './nav';

export const metadata = { title: 'Command Center' };

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const { d, cal, plan, review } = await asUser(staff.userId, async (tx) => ({
    review: ((await tx`select orders_review as r from supply.settings where brand_id = ${staff.brand.id}`)[0]?.r ?? []) as { order: string; why: string }[],
    d: await dashboard(tx, staff.brand.id, staff.today), cal: await calendar(tx, staff.brand.id, staff.today), plan: await replenishmentPlan(tx, staff.brand.id, staff.today) }));
  const risky = plan.filter((p) => ['stockout', 'critical', 'reorder'].includes(p.status));
  const fin = d.items.filter((i) => i.kind === 'finished_good');
  return (
    <>
      <PageHeader title="Supply Command Center" description={`${staff.brand.name} · ${staff.today} · quantities are kept per item in their own unit and never summed across units.`}
        actions={QUICK_ACTIONS.slice(0, 4).map((a) => <LinkButton key={a.href} href={a.href} size="sm" variant="outline">{a.label}</LinkButton>)} />
      <Flash sp={sp} />
      {review.length > 0 && <div className="mb-6"><Notice tone="warn"><b>Shopify orders that need you</b><ul className="mt-1 list-disc pl-5">{review.map((r) => <li key={r.order}>{r.order}: {r.why}</li>)}</ul></Notice></div>}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Total inventory value" value={<Money v={d.valueTotal} cur={cur} />} hint={d.valueKnown ? 'At lot cost (landed). Includes own stock in transit, excludes damaged.' : 'Some lots have no cost yet: value is understated.'} href="/supply/reports" />
        <Stat label="Raw materials" value={<Money v={d.valueRaw} cur={cur} />} href="/supply/inventory?kind=raw_material" />
        <Stat label="Packaging" value={<Money v={d.valuePack} cur={cur} />} href="/supply/inventory?kind=packaging" />
        <Stat label="Finished products" value={<Money v={d.valueFinished} cur={cur} />} href="/supply/inventory?kind=finished_good" />
        <Stat label="Open purchase orders" value={d.po.open} hint={d.po.overdueDispatch ? `${d.po.overdueDispatch} past expected dispatch` : 'None overdue for dispatch'} tone={d.po.overdueDispatch ? 'warn' : undefined} href="/supply/purchase-orders" />
        <Stat label="Shipments in transit" value={d.shipments.open} hint={d.shipments.delayed ? `${d.shipments.delayed} past their expected arrival` : 'None delayed'} tone={d.shipments.delayed ? 'warn' : undefined} href="/supply/shipments" />
        <Stat label="Awaiting inspection" value={d.qcPending} hint="Received or produced, not usable until a person releases it" tone={d.qcPending ? 'warn' : undefined} href="/supply/quality" />
        <Stat label="Needs reorder or at risk" value={risky.length} hint={risky.slice(0, 3).map((r) => r.item.sku).join(', ') || 'Nothing at risk'} tone={risky.some((r) => r.status !== 'reorder') ? 'bad' : risky.length ? 'warn' : 'ok'} href="/supply/planning" />
      </div>
      <p className="-mt-4 mb-6 text-xs text-muted">Open commitments: <Money v={d.po.committed} cur={cur} /> · POs awaiting approval: {d.po.awaitingApproval} · production active: {d.production.active} · transfers in transit: {d.transfersInTransit} · damage awaiting approval: {d.damagePending} · finance requests pending: {d.financePending}</p>

      <Section title="Finished products: where every unit is" description="Each unit is in exactly one column. Available to sell excludes reserved, quality hold and anything still coming.">
        <Help>
          <p><b>Available</b>: physically here, approved, not promised. <b>Reserved</b>: promised to customer orders or production. <b>Quality hold</b>: received or produced, waiting for inspection.</p>
          <p><b>In transit</b>: our own stock moving between warehouses. <b>In production</b>: confirmed batches not finished yet. <b>On order</b>: approved purchase quantity the supplier has not dispatched.</p>
        </Help>
        <Table><thead><tr><Th>Product</Th><Th className="text-right">Available</Th><Th className="text-right">Reserved</Th><Th className="text-right">Quality hold</Th><Th className="text-right">In transit</Th><Th className="text-right">In production</Th><Th className="text-right">On order</Th><Th>Cover</Th></tr></thead>
          <tbody>{fin.map((i) => { const p = plan.find((x) => x.item.id === i.id); return (
            <tr key={i.id}><Td><a className="font-semibold text-electric" href={`/supply/inventory/${i.id}`}>{i.name}</a><div className="text-[11px] text-muted">{i.sku}</div></Td>
              <Td className="text-right font-bold"><Qty v={i.available} unit={i.base_unit} /></Td><Td className="text-right"><Qty v={i.reserved} unit={i.base_unit} /></Td><Td className="text-right"><Qty v={i.quality_hold} unit={i.base_unit} /></Td>
              <Td className="text-right"><Qty v={i.own_in_transit + i.supplier_in_transit} unit={i.base_unit} /></Td><Td className="text-right"><Qty v={i.in_production} unit={i.base_unit} /></Td><Td className="text-right"><Qty v={i.on_order} unit={i.base_unit} /></Td>
              <Td>{p?.coverDays !== null && p?.coverDays !== undefined ? `${Math.floor(p.coverDays)} days` : '—'} {p && <StatusBadge s={p.status} />}{p?.stockoutDate && <div className="text-[11px] text-muted">Runs out {p.stockoutDate}{p.stockoutBeforeNextArrival ? ' before next arrival' : ''}</div>}</Td></tr>); })}</tbody></Table>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Inventory value by warehouse"><div className="p-4"><ValueBars data={d.byWarehouse.map((w) => ({ label: `${w.code}${w.status === 'planned' ? ' (planned)' : ''}`, value: w.value }))} /></div></Section>
        <Section title="Purchase spending by month" description="Approved purchase orders by order month."><div className="p-4"><SpendBars data={d.spend} /></div></Section>
      </div>

      <Section title="Stock and reorder signals" description="From the replenishment planner. Quantities in each item's own unit." action={<LinkButton href="/supply/planning" size="sm" variant="outline">Open planner</LinkButton>}>
        <Table><thead><tr><Th>Item</Th><Th>Status</Th><Th className="text-right">Available</Th><Th className="text-right">Daily need</Th><Th>Runs out</Th><Th>Recommended order</Th></tr></thead>
          <tbody>{risky.slice(0, 10).map((p) => (
            <tr key={p.item.id}><Td><a className="font-semibold text-electric" href={`/supply/inventory/${p.item.id}`}>{p.item.sku}</a> <span className="text-xs text-muted">{p.item.name}</span></Td><Td><StatusBadge s={p.status} /></Td>
              <Td className="text-right"><Qty v={p.item.available} unit={p.item.base_unit} /></Td><Td className="text-right"><Qty v={Math.round(p.daily * 100) / 100} unit={p.item.base_unit} /></Td><Td>{p.stockoutDate ?? '—'}</Td>
              <Td>{p.recommendQty > 0 ? <><Qty v={p.recommendQty} unit={p.item.base_unit} /> {p.supplier && <span className="text-xs text-muted">from {p.supplier.name} by {p.orderByDate}</span>}</> : '—'}</Td></tr>
          ))}{risky.length === 0 && <tr><Td colSpan={6} className="text-center text-muted">Nothing needs reordering today.</Td></tr>}</tbody></Table>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Upcoming supply calendar" id="calendar" description="Next 60 days: dispatches, arrivals, production and payment due dates (from terms; payments are recorded in Madvert Profit).">
          <Table><tbody>{cal.slice(0, 20).map((c, i) => (
            <tr key={i}><Td className="whitespace-nowrap">{c.day}{c.day < staff.today && <Badge tone="bad" className="ml-1">Overdue</Badge>}</Td><Td>{c.kind}</Td><Td><a className="text-electric" href={c.href}>{c.ref}</a></Td></tr>
          ))}{cal.length === 0 && <tr><Td className="text-muted">Nothing scheduled.</Td></tr>}</tbody></Table>
        </Section>
        <Section title="Expiring within 90 days">
          <Table><tbody>{d.expiring.map((e, i) => (
            <tr key={i}><Td>{e.sku}<div className="text-[11px] text-muted">Lot {e.code} · {e.wh}</div></Td><Td>{e.expiry}</Td><Td className="text-right">{Number(e.qty).toLocaleString('en-PK')}</Td></tr>
          ))}{d.expiring.length === 0 && <tr><Td className="text-muted">No lots expire in the next 90 days.</Td></tr>}</tbody></Table>
        </Section>
      </div>
    </>
  );
}

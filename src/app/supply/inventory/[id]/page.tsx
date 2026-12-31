import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { pipeline, replenishmentPlan } from '@/modules/supply/insight';
import { Badge, Button, Input, Label, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, KIND_LABEL, Money, Qty, Section, StatusBadge, label } from '@/components/supply/ui';
import { setLotCostAction } from '../../actions';
import { ProjectionChart } from '@/components/supply/charts';

export default async function Item({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const data = await asUser(staff.userId, async (tx) => {
    const [item] = await tx`select i.*, p.sku as profit_sku from supply.items i left join profit.products p on p.id = i.profit_product_id where i.id = ${id} and i.brand_id = ${staff.brand.id}`;
    if (!item) return null;
    const lots = await tx`select l.id as lot_id, l.code, l.supplier_lot, l.expiry_date::text as expiry, l.qc_status, l.unit_cost_minor::text as cost, w.code as wh, b.bucket, b.quantity::text as qty
      from supply.balances b join supply.lots l on l.id = b.lot_id join supply.warehouses w on w.id = b.warehouse_id where b.item_id = ${id} and b.quantity <> 0 order by w.code, l.expiry_date nulls last, l.code, b.bucket`;
    const moves = await tx`select m.occurred_at, m.movement_type, m.bucket, m.quantity::text as qty, m.reason_code, w.code as wh, l.code as lot, m.ref_type from supply.movements m join supply.warehouses w on w.id = m.warehouse_id join supply.lots l on l.id = m.lot_id
      where m.item_id = ${id} order by m.id desc limit 40`;
    const sups = await tx`select s.id, s.name, si.unit_price_minor::text as price, si.moq::text as moq, si.production_lead_days, si.transport_lead_days, si.is_preferred from supply.supplier_items si join supply.suppliers s on s.id = si.supplier_id where si.item_id = ${id}`;
    const usedIn = await tx`select o.sku, o.name, b.version, c.qty_per_output::text as qty, c.yield_pct::text as yield from supply.bom_components c join supply.boms b on b.id = c.bom_id join supply.items o on o.id = b.item_id where c.item_id = ${id} and b.status = 'active'`;
    const pipe = (await pipeline(tx, staff.brand.id)).find((p) => p.id === id);
    const plan = (await replenishmentPlan(tx, staff.brand.id, staff.today)).find((p) => p.item.id === id);
    return { item, lots, moves, sups, usedIn, pipe, plan };
  });
  if (!data) notFound();
  const { item, lots, moves, sups, usedIn, pipe, plan } = data;
  const u = item.base_unit as string;
  return (
    <>
      <PageHeader title={`${item.sku} · ${item.name}`} description={<>{KIND_LABEL[item.kind]} · base unit {u} · spec <Badge tone={item.spec_status === 'validated' ? 'ok' : 'warn'}>{label(item.spec_status)}</Badge>{item.profit_sku && <> · linked to Profit product {item.profit_sku}</>}{item.shopify_variant_id ? ` · Shopify variant ${item.shopify_variant_id}` : ' · not mapped to Shopify'}</>} />
      <Flash sp={sp} />
      {pipe && <div className="mb-6 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4 lg:grid-cols-8">
        {([['Available', pipe.available], ['Reserved', pipe.reserved], ['Quality hold', pipe.quality_hold], ['Damaged', pipe.damaged], ['In production (WIP)', pipe.wip], ['Own in transit', pipe.own_in_transit], ['Supplier in transit', pipe.supplier_in_transit], ['On order', pipe.on_order]] as const).map(([l, v]) => (
          <div key={l} className="rounded-lg border border-line bg-surface p-3"><p className="text-[11px] text-muted">{l}</p><p className="font-bold"><Qty v={v} unit={u} /></p></div>))}
      </div>}
      {plan && plan.daily > 0 && <Section title="Projected stock" description={`Daily need ${plan.daily.toFixed(2)} ${u} (${plan.demandSource === 'dependent' ? 'from finished-product demand through BOMs' : `forecast: ${plan.forecastNote}`}). Lead time ${plan.leadDays} days, reorder point ${Math.round(plan.reorderPoint).toLocaleString('en-PK')} ${u}.`}>
        <div className="p-4"><ProjectionChart data={plan.series} unit={u} reorderPoint={plan.reorderPoint} /></div>
        <p className="px-5 pb-4 text-xs text-muted"><StatusBadge s={plan.status} /> {plan.stockoutDate ? `Projected to run out on ${plan.stockoutDate}${plan.stockoutBeforeNextArrival ? `, before the next arrival (${plan.nextArrival?.label} on ${plan.nextArrival?.date})` : ''}.` : 'No stockout projected in 120 days.'}
          {plan.recommendQty > 0 && <> Recommended order: <b><Qty v={plan.recommendQty} unit={u} /></b>{plan.supplier && ` from ${plan.supplier.name}`} by {plan.orderByDate}.</>}</p>
      </Section>}
      <Section title="Lots by warehouse" description="FEFO: the lot that expires first is used first.">
        <Table><thead><tr><Th>Warehouse</Th><Th>Lot</Th><Th>Supplier lot</Th><Th>Expiry</Th><Th>QC</Th><Th>State</Th><Th className="text-right">Quantity</Th><Th className="text-right">Unit cost</Th></tr></thead>
          <tbody>{lots.map((l, i) => <tr key={i}><Td>{l.wh}</Td><Td>{l.code}</Td><Td>{l.supplier_lot ?? '—'}</Td><Td>{l.expiry ?? '—'}</Td><Td><StatusBadge s={l.qc_status} /></Td><Td>{label(l.bucket)}</Td><Td className="text-right"><Qty v={l.qty} unit={u} /></Td><Td className="text-right">{l.cost ? <><Money v={Number(l.cost) * (u === 'g' ? 1000 : 1)} cur={cur} />/{u === 'g' ? 'kg' : u}</> : '—'}</Td></tr>)}</tbody></Table>
        {staff.caps.configure && [...new Map(lots.filter((l) => l.cost === null).map((l) => [l.lot_id, l.code])).entries()].map(([lotId, code]) => (
          <form key={lotId} action={setLotCostAction} className="flex flex-wrap items-end gap-3 border-t border-line p-5">
            <input type="hidden" name="lotId" value={lotId} /><input type="hidden" name="back" value={`/supply/inventory/${id}`} />
            <Label>Cost of lot {code} ({cur} per {u})<Input name="unitCost" inputMode="decimal" required /></Label><Button variant="outline">Save cost</Button>
          </form>))}
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Suppliers">
          <Table><tbody>{sups.map((s) => <tr key={s.id}><Td><a className="text-electric" href={`/supply/suppliers/${s.id}`}>{s.name}</a>{s.is_preferred && <Badge className="ml-1" tone="info">Preferred</Badge>}</Td><Td>{s.price ? <><Money v={Number(s.price) * (u === 'g' ? 1000 : 1)} cur={cur} />/{u === 'g' ? 'kg' : u}</> : '—'}</Td><Td>MOQ <Qty v={s.moq} unit={u} /></Td><Td>{(s.production_lead_days ?? 0) + (s.transport_lead_days ?? 0)} days</Td></tr>)}
            {sups.length === 0 && <tr><Td className="text-muted">No supplier linked.</Td></tr>}</tbody></Table>
        </Section>
        <Section title="Used in">
          <Table><tbody>{usedIn.map((b, i) => <tr key={i}><Td>{b.sku} v{b.version}</Td><Td><Qty v={b.qty} unit={u} /> per unit at {Number(b.yield)} % yield</Td></tr>)}{usedIn.length === 0 && <tr><Td className="text-muted">Not used in an active BOM.</Td></tr>}</tbody></Table>
        </Section>
      </div>
      <Section title="Recent movements" action={<a className="text-xs text-electric" href={`/supply/movements?item=${id}`}>All movements</a>}>
        <Table><thead><tr><Th>When</Th><Th>Type</Th><Th>Warehouse</Th><Th>Lot</Th><Th>State</Th><Th className="text-right">Change</Th><Th>Reason</Th></tr></thead>
          <tbody>{moves.map((m, i) => <tr key={i}><Td className="whitespace-nowrap text-xs">{new Date(m.occurred_at).toLocaleString('en-PK', { timeZone: staff.brand.timezone })}</Td><Td>{label(m.movement_type)}</Td><Td>{m.wh}</Td><Td>{m.lot}</Td><Td>{label(m.bucket)}</Td>
            <Td className={`text-right ${Number(m.qty) < 0 ? 'text-bad' : ''}`}>{Number(m.qty) > 0 ? '+' : ''}<Qty v={m.qty} unit={u} /></Td><Td>{m.reason_code ?? '—'}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

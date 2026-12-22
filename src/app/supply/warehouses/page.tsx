import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { stockByWarehouse } from '@/modules/supply/insight';
import { Badge, Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Qty, Section, StatusBadge, label } from '@/components/supply/ui';
import { createWarehouseAction } from '../actions';

export const metadata = { title: 'Warehouses' };
export default async function Warehouses({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const d = await asUser(staff.userId, async (tx) => ({
    whs: await tx`select w.*, (select count(*) from supply.locations l where l.warehouse_id = w.id)::int as zones, (select string_agg(l.name, ', ' order by l.code) from supply.locations l where l.warehouse_id = w.id) as zone_names from supply.warehouses w where w.brand_id = ${staff.brand.id} order by w.status = 'planned', w.code`,
    stock: await stockByWarehouse(tx, staff.brand.id),
    incoming: await tx`select destination_warehouse_id as wh, count(*)::int n from supply.shipments where brand_id = ${staff.brand.id} and status in ('in_transit', 'partially_received') group by 1`,
    outgoing: await tx`select from_warehouse_id as wh, count(*)::int n from supply.transfers where brand_id = ${staff.brand.id} and status in ('approved', 'dispatched', 'partially_received') group by 1`,
  }));
  return (
    <>
      <PageHeader title="Warehouses and locations" description="Stock in different countries is kept apart: a unit in Dubai is never counted as able to fulfil a Pakistani order. Planned warehouses hold no stock and cannot fulfil." />
      <Flash sp={sp} />
      {d.whs.map((w) => { const rows = d.stock.filter((r) => r.warehouse_id === w.id); const value = rows.reduce((a, r) => a + Number(r.value), 0); return (
        <Section key={w.id} id={w.code} title={`${w.code} · ${w.name}`} description={<>{w.city ? `${w.city}, ` : ''}{w.country} · {label(w.kind)} · {w.fulfillment_enabled ? `fulfils ${w.fulfillment_markets.join(', ')}` : 'not a fulfilment location'}{w.zones ? ` · ${w.zone_names}` : ''}{w.capacity_note ? ` · ${w.capacity_note}` : ''}</>}
          action={<div className="flex items-center gap-2"><StatusBadge s={w.status} /><Badge>{(d.incoming.find((x) => x.wh === w.id)?.n ?? 0)} incoming</Badge><Badge>{(d.outgoing.find((x) => x.wh === w.id)?.n ?? 0)} outgoing transfers</Badge></div>}>
          {rows.length === 0 ? <p className="p-5 text-sm text-muted">{w.status === 'planned' ? 'Planned location: no inventory. Activate it in settings once it is real.' : 'No stock recorded.'}</p> :
            <Table><thead><tr><Th>Item</Th><Th className="text-right">Available</Th><Th className="text-right">Reserved</Th><Th className="text-right">Quality hold</Th><Th className="text-right">Damaged</Th><Th className="text-right">WIP</Th><Th className="text-right">Arriving (own)</Th><Th className="text-right">Value</Th></tr></thead>
              <tbody>{rows.map((r) => <tr key={r.item_id}><Td><a className="text-electric" href={`/supply/inventory/${r.item_id}`}>{r.sku}</a> <span className="text-xs text-muted">{r.name}</span></Td>
                {(['available', 'reserved', 'quality_hold', 'damaged', 'wip', 'in_transit'] as const).map((k) => <Td key={k} className="text-right"><Qty v={r[k]} unit={r.base_unit} /></Td>)}<Td className="text-right"><Money v={Number(r.value)} cur={cur} /></Td></tr>)}
                <tr><Td className="font-bold">Total value</Td><Td colSpan={6} /><Td className="text-right font-bold"><Money v={value} cur={cur} /></Td></tr></tbody></Table>}
        </Section>); })}
      <Section title="Add a warehouse">
        <form action={createWarehouseAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label>Code<Input name="code" required placeholder="LHR" /></Label>
          <Label>Name<Input name="name" required /></Label>
          <Label>City<Input name="city" /></Label>
          <Label>Country (ISO)<Input name="country" defaultValue="PK" maxLength={2} /></Label>
          <Label>Type<Select name="kind"><option value="warehouse">Warehouse</option><option value="processing">Processing</option><option value="collection_point">Collection point</option><option value="distribution">Distribution</option></Select></Label>
          <Label>Status<Select name="status"><option value="active">Active</option><option value="planned">Planned</option></Select></Label>
          <Label className="md:col-span-1">Capacity note<Input name="capacityNote" /></Label>
          <Button className="self-end" disabled={!staff.caps.configure}>Add warehouse</Button>
        </form>
      </Section>
    </>
  );
}

import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { itemsList, suppliersList, warehousesList } from '@/modules/supply/lookups';
import { UNITS } from '@/modules/supply/units';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Section, StatusBadge } from '@/components/supply/ui';
import { createPoAction } from '../actions';

export const metadata = { title: 'Purchase orders' };
export default async function POs({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const d = await asUser(staff.userId, async (tx) => ({
    pos: await tx`select p.id, p.number, p.status, p.order_date::text as d, p.expected_delivery::text as eta, p.total_minor, s.name as supplier, w.code as wh,
        (select string_agg(i.sku, ', ') from supply.purchase_order_lines l join supply.items i on i.id = l.item_id where l.purchase_order_id = p.id) as items
      from supply.purchase_orders p join supply.suppliers s on s.id = p.supplier_id join supply.warehouses w on w.id = p.destination_warehouse_id
      where p.brand_id = ${staff.brand.id} and (${sp.status ?? null}::text is null or p.status = ${sp.status ?? null}) order by p.created_at desc limit 200`,
    items: await itemsList(tx, staff.brand.id), sups: await suppliersList(tx, staff.brand.id), whs: await warehousesList(tx, staff.brand.id),
  }));
  return (
    <>
      <PageHeader title="Purchase orders" description="Draft → approval → sent → confirmed → in production → ready → dispatched → received → closed. A purchase order is a commitment, never proof of payment; payments are recorded in Madvert Profit." />
      <Flash sp={sp} />
      <Section title="Orders">
        <Table><thead><tr><Th>PO</Th><Th>Supplier</Th><Th>Items</Th><Th>To</Th><Th>Ordered</Th><Th>Expected</Th><Th>Status</Th><Th className="text-right">Total</Th></tr></thead>
          <tbody>{d.pos.map((p) => <tr key={p.id}><Td><a className="font-semibold text-electric" href={`/supply/purchase-orders/${p.id}`}>{p.number}</a></Td><Td>{p.supplier}</Td><Td className="text-xs">{p.items}</Td><Td>{p.wh}</Td><Td>{p.d}</Td>
            <Td>{p.eta ?? '—'}</Td><Td><StatusBadge s={p.status} /></Td><Td className="text-right"><Money v={Number(p.total_minor)} cur={cur} /></Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Create purchase order" id="new" description="Prices in PKR per the unit you order in (e.g. 12000 per kg). Up to 5 lines here; quantities convert to the item's base unit.">
        <form action={createPoAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="key" value={crypto.randomUUID()} />
          <Label>Supplier<Select name="supplierId" defaultValue={sp.supplier} required>{d.sups.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Label>
          <Label>Deliver to<Select name="warehouseId">{d.whs.filter((w) => w.status === 'active').map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select></Label>
          <Label>Order date<Input type="date" name="orderDate" defaultValue={staff.today} /></Label>
          <Label>Expected delivery<Input type="date" name="expectedDelivery" /></Label>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="grid gap-2 md:col-span-4 md:grid-cols-4">
              <Select name={`line[${i}].itemId`} aria-label={`Item ${i + 1}`}><option value="">{i === 0 ? 'Choose item' : 'Another item (optional)'}</option>{d.items.filter((x) => x.kind !== 'bundle').map((x) => <option key={x.id} value={x.id}>{x.sku} · {x.name}</option>)}</Select>
              <Input name={`line[${i}].qty`} placeholder="Quantity" inputMode="decimal" aria-label="Quantity" />
              <Select name={`line[${i}].unit`} aria-label="Unit">{Object.keys(UNITS).map((u) => <option key={u} value={u}>{u}</option>)}</Select>
              <Input name={`line[${i}].price`} placeholder="Price per unit (PKR)" inputMode="decimal" aria-label="Price" />
            </div>))}
          <Label>Transport (PKR)<Input name="transport" inputMode="decimal" /></Label>
          <Label>Discount (PKR)<Input name="discount" inputMode="decimal" /></Label>
          <Label>Tax (PKR)<Input name="tax" inputMode="decimal" /></Label>
          <Label hint="Requested before dispatch; paid in Profit">Advance (PKR)<Input name="advance" inputMode="decimal" /></Label>
          <Label>Payment terms (days)<Input name="terms" inputMode="numeric" /></Label>
          <Label className="md:col-span-3">Quality requirements<Input name="quality" placeholder="e.g. Certificate of analysis with each lot" /></Label>
          <Label className="md:col-span-3">Notes<Input name="notes" /></Label>
          <Button className="self-end" disabled={!staff.caps.procure}>Create draft</Button>
        </form>
      </Section>
    </>
  );
}

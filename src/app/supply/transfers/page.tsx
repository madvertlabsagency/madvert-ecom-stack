import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { itemsList, warehousesList } from '@/modules/supply/lookups';
import { UNITS } from '@/modules/supply/units';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section, StatusBadge } from '@/components/supply/ui';
import { createTransferAction } from '../actions';

export const metadata = { title: 'Stock transfers' };
export default async function Transfers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => ({
    list: await tx`select t.id, t.number, t.status, t.dispatched_on::text dd, t.expected_arrival::text ea, t.received_on::text rd, f.code src, w.code dst,
        (select string_agg(i.sku, ', ') from supply.transfer_lines l join supply.items i on i.id = l.item_id where l.transfer_id = t.id) as items
      from supply.transfers t join supply.warehouses f on f.id = t.from_warehouse_id join supply.warehouses w on w.id = t.to_warehouse_id where t.brand_id = ${staff.brand.id} order by t.created_at desc limit 100`,
    items: await itemsList(tx, staff.brand.id), whs: await warehousesList(tx, staff.brand.id),
  }));
  return (
    <>
      <PageHeader title="Stock transfers" description="Draft → approved → dispatched → received → reconciled. Stock leaves the source when dispatched and becomes usable at the destination only when received." />
      <Flash sp={sp} />
      <Section title="Transfers">
        <Table><thead><tr><Th>Transfer</Th><Th>Route</Th><Th>Items</Th><Th>Dispatched</Th><Th>Expected</Th><Th>Received</Th><Th>Status</Th></tr></thead>
          <tbody>{d.list.map((t) => <tr key={t.id}><Td><a className="font-semibold text-electric" href={`/supply/transfers/${t.id}`}>{t.number}</a></Td><Td>{t.src} → {t.dst}</Td><Td className="text-xs">{t.items}</Td><Td>{t.dd ?? '—'}</Td><Td>{t.ea ?? '—'}</Td><Td>{t.rd ?? '—'}</Td><Td><StatusBadge s={t.status} /></Td></tr>)}</tbody></Table>
      </Section>
      <Section title="New transfer" id="new">
        <form action={createTransferAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label>From<Select name="from">{d.whs.filter((w) => w.status === 'active').map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select></Label>
          <Label>To<Select name="to">{d.whs.filter((w) => w.status !== 'inactive').map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}{w.status === 'planned' ? ' (planned)' : ''}</option>)}</Select></Label>
          <Label>Expected arrival<Input type="date" name="expectedArrival" /></Label>
          <Label>Transport cost (PKR)<Input name="transport" inputMode="decimal" /></Label>
          {[0, 1, 2].map((i) => <div key={i} className="grid gap-2 md:col-span-4 md:grid-cols-3">
            <Select name={`line[${i}].itemId`} aria-label="Item"><option value="">{i ? 'Another item (optional)' : 'Choose item'}</option>{d.items.filter((x) => x.kind !== 'bundle').map((x) => <option key={x.id} value={x.id}>{x.sku} · {x.name}</option>)}</Select>
            <Input name={`line[${i}].qty`} placeholder="Quantity" inputMode="decimal" aria-label="Quantity" />
            <Select name={`line[${i}].unit`} aria-label="Unit">{Object.keys(UNITS).map((u) => <option key={u}>{u}</option>)}</Select></div>)}
          <Label>Carrier<Input name="carrier" /></Label>
          <Label>Tracking number<Input name="tracking" /></Label>
          <Label>Notes<Input name="notes" /></Label>
          <Button className="self-end" disabled={!staff.caps.operate}>Create draft</Button>
        </form>
      </Section>
    </>
  );
}

import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { Badge, Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Section } from '@/components/supply/ui';
import { createSupplierAction } from '../actions';

export const metadata = { title: 'Suppliers' };
export default async function Suppliers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const rows = await asUser(staff.userId, (tx) => tx`select s.id, s.name, s.city, s.is_sample_profile, s.profit_party_id,
      (select string_agg(i.sku, ', ' order by i.sku) from supply.supplier_items si join supply.items i on i.id = si.item_id where si.supplier_id = s.id) as materials,
      (select count(*) from supply.purchase_orders p where p.supplier_id = s.id and p.status not in ('draft', 'approval_required', 'received', 'closed', 'cancelled'))::int as open_pos,
      (select coalesce(sum(total_minor), 0) from supply.purchase_orders p where p.supplier_id = s.id and p.status not in ('draft', 'approval_required', 'cancelled'))::bigint as ordered,
      (select min(coalesce(sh.expected_arrival, p.expected_delivery))::text from supply.purchase_orders p left join supply.shipments sh on sh.purchase_order_id = p.id and sh.status = 'in_transit'
        where p.supplier_id = s.id and p.status not in ('draft', 'approval_required', 'received', 'closed', 'cancelled')) as next_delivery
    from supply.suppliers s where s.brand_id = ${staff.brand.id} order by s.name`);
  return (
    <>
      <PageHeader title="Suppliers" description="One profile per supplier, however many materials they supply. Money owed and payments live in Madvert Profit; each supplier links to its Profit vendor." />
      <Flash sp={sp} />
      <Section title="Supplier directory">
        <Table><thead><tr><Th>Supplier</Th><Th>Materials</Th><Th className="text-right">Ordered (approved)</Th><Th className="text-right">Open POs</Th><Th>Next delivery</Th><Th>Finance</Th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><Td><a className="font-semibold text-electric" href={`/supply/suppliers/${r.id}`}>{r.name}</a>{r.is_sample_profile && <Badge tone="demo" className="ml-1">Sample details</Badge>}<div className="text-[11px] text-muted">{r.city}</div></Td>
            <Td className="text-xs">{r.materials ?? '—'}</Td><Td className="text-right"><Money v={Number(r.ordered)} cur={cur} /></Td><Td className="text-right">{r.open_pos}</Td><Td>{r.next_delivery ?? '—'}</Td>
            <Td>{r.profit_party_id ? <Badge tone="ok">Linked to Profit</Badge> : <Badge>Not linked</Badge>}</Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Add supplier" id="new">
        <form action={createSupplierAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label>Name<Input name="name" required /></Label>
          <Label>Type<Select name="vendorType"><option value="raw_material">Raw material</option><option value="packaging">Packaging</option><option value="finished_goods">Finished products</option><option value="manufacturing">Manufacturing</option><option value="transport">Transport</option><option value="other">Other</option></Select></Label>
          <Label>Contact person<Input name="contactName" /></Label>
          <Label>Phone<Input name="phone" /></Label>
          <Label>WhatsApp<Input name="whatsapp" /></Label>
          <Label>Email<Input name="email" type="email" /></Label>
          <Label>City<Input name="city" /></Label>
          <Label hint="Days after delivery">Payment terms<Input name="terms" inputMode="numeric" /></Label>
          <Label hint="% paid before dispatch">Advance<Input name="advancePct" inputMode="decimal" /></Label>
          <Label className="md:col-span-2">Notes<Input name="notes" /></Label>
          <Button className="self-end" disabled={!staff.caps.procure}>Add supplier</Button>
        </form>
      </Section>
    </>
  );
}

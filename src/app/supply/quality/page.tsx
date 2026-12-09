import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Qty, Section, StatusBadge, label } from '@/components/supply/ui';
import { inspectAction } from '../actions';

export const metadata = { title: 'Quality control' };
export default async function Quality({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => ({
    open: await tx`select n.id, n.number, n.status, n.source_type, n.qty_inspected::text qty, n.created_at, l.code as lot, l.supplier_lot, l.expiry_date::text expiry, i.sku, i.name, i.base_unit, w.code as wh, s.name as supplier
      from supply.inspections n join supply.lots l on l.id = n.lot_id join supply.items i on i.id = l.item_id join supply.warehouses w on w.id = n.warehouse_id left join supply.suppliers s on s.id = l.supplier_id
      where n.brand_id = ${staff.brand.id} and n.status in ('awaiting', 'under_testing') order by n.created_at`,
    done: await tx`select n.number, n.status, n.qty_accepted::text a, n.qty_rejected::text r, n.rejection_reason, n.decided_at, l.code as lot, i.sku, i.base_unit, p.email
      from supply.inspections n join supply.lots l on l.id = n.lot_id join supply.items i on i.id = l.item_id left join core.profiles p on p.id = n.decided_by
      where n.brand_id = ${staff.brand.id} and n.status not in ('awaiting', 'under_testing') order by n.decided_at desc limit 50`,
  }));
  return (
    <>
      <PageHeader title="Quality control" description="Received materials and produced batches wait here. Only a person with quality permission can release stock; AI never releases a batch. Lab reports and certificates are not invented: attach the real ones." />
      <Flash sp={sp} />
      {!staff.caps.quality && <Notice tone="warn">You can view inspections but not decide them. Ask the founder to grant you the Quality Controller role.</Notice>}
      {d.open.map((n) => (
        <Section key={n.id} title={`${n.number} · ${n.sku} lot ${n.lot}`} description={`${n.name} · ${label(n.source_type)} · ${n.wh}${n.supplier ? ` · ${n.supplier}` : ''}${n.supplier_lot ? ` · supplier batch ${n.supplier_lot}` : ''}${n.expiry ? ` · expires ${n.expiry}` : ''}`} action={<StatusBadge s={n.status} />}>
          <form action={inspectAction} className="grid gap-3 p-5 md:grid-cols-6">
            <input type="hidden" name="id" value={n.id} />
            <p className="text-sm md:col-span-6">Inspecting <b><Qty v={n.qty} unit={n.base_unit} /></b> ({n.base_unit}).</p>
            <Label>Decision<Select name="decision"><option value="approved">Approve all</option><option value="partial">Accept part, reject part</option><option value="conditional">Conditionally accept</option><option value="under_testing">Send for testing</option><option value="rejected">Reject all</option></Select></Label>
            <Label>Accepted ({n.base_unit})<Input name="accepted" inputMode="decimal" /></Label>
            <Label>Rejected ({n.base_unit})<Input name="rejected" inputMode="decimal" /></Label>
            <Label className="md:col-span-3">Rejection reason<Input name="reason" /></Label>
            <Label className="md:col-span-3">Corrective action<Input name="corrective" /></Label>
            <Label className="md:col-span-2">Notes<Input name="notes" /></Label>
            <Button className="self-end" disabled={!staff.caps.quality}>Record decision</Button>
          </form>
        </Section>))}
      {d.open.length === 0 && <Notice tone="ok">Nothing is waiting for inspection.</Notice>}
      <Section title="Decided">
        <Table><thead><tr><Th>Inspection</Th><Th>Lot</Th><Th>Result</Th><Th className="text-right">Accepted</Th><Th className="text-right">Rejected</Th><Th>Reason</Th><Th>By</Th></tr></thead>
          <tbody>{d.done.map((n) => <tr key={n.number}><Td>{n.number}</Td><Td>{n.sku} {n.lot}</Td><Td><StatusBadge s={n.status} /></Td><Td className="text-right"><Qty v={n.a} unit={n.base_unit} /></Td><Td className="text-right"><Qty v={n.r} unit={n.base_unit} /></Td><Td>{n.rejection_reason ?? '—'}</Td><Td className="text-xs">{n.email}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

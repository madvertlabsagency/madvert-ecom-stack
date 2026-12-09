import { PrintButton } from '@/components/supply/print-button';
import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { Button, Input, Label, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Qty, Section, StatusBadge } from '@/components/supply/ui';
import { transferStepAction } from '../../actions';

export default async function Transfer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => {
    const [t] = await tx`select t.*, t.dispatched_on::text dd, t.expected_arrival::text ea, t.received_on::text rd, f.code src, f.name srcname, w.code dst, w.name dstname from supply.transfers t join supply.warehouses f on f.id = t.from_warehouse_id join supply.warehouses w on w.id = t.to_warehouse_id where t.id = ${id} and t.brand_id = ${staff.brand.id}`;
    if (!t) return null;
    const lines = await tx`select l.*, l.qty_requested::text rq, l.qty_dispatched::text dq, l.qty_received::text rcv, l.qty_damaged::text dmg, l.qty_missing::text mis, i.sku, i.base_unit, lot.code as lot from supply.transfer_lines l join supply.items i on i.id = l.item_id left join supply.lots lot on lot.id = l.lot_id where l.transfer_id = ${id}`;
    return { t, lines };
  });
  if (!d) notFound();
  const { t, lines } = d;
  return (
    <>
      <PageHeader title={`${t.number} · ${t.src} → ${t.dst}`} description={<>{t.srcname} to {t.dstname} · dispatched {t.dd ?? '—'} · expected {t.ea ?? '—'}{t.rd ? ` · received ${t.rd}` : ''}{t.carrier ? ` · ${t.carrier} ${t.tracking_number ?? ''}` : ''} · transport <Money v={Number(t.transport_minor)} cur={staff.settings.currency} /> · <StatusBadge s={t.status} /></>}
        actions={<PrintButton label="Print transfer note" />} />
      <Flash sp={sp} />
      <Section title="Items" description="Lots are picked first-expiry first when dispatched.">
        <Table><thead><tr><Th>Item</Th><Th>Lot</Th><Th className="text-right">Requested</Th><Th className="text-right">Dispatched</Th><Th className="text-right">Received</Th><Th className="text-right">Damaged</Th><Th className="text-right">Missing</Th></tr></thead>
          <tbody>{lines.map((l) => <tr key={l.id}><Td>{l.sku}</Td><Td className="text-xs">{l.lot ?? 'picked at dispatch'}</Td>{[l.rq, l.dq, l.rcv, l.dmg, l.mis].map((v, i) => <Td key={i} className="text-right"><Qty v={v} unit={l.base_unit} /></Td>)}</tr>)}</tbody></Table>
      </Section>
      {t.status === 'draft' && <form action={transferStepAction} className="mb-6"><input type="hidden" name="id" value={id} /><input type="hidden" name="step" value="approve" /><Button disabled={!staff.caps.approve}>Approve transfer</Button></form>}
      {t.status === 'approved' && <form action={transferStepAction} className="mb-6 flex items-end gap-2"><input type="hidden" name="id" value={id} /><input type="hidden" name="step" value="dispatch" />
        <Label>Dispatched on<Input type="date" name="date" defaultValue={staff.today} /></Label><Button disabled={!staff.caps.operate}>Dispatch</Button></form>}
      {['dispatched', 'partially_received'].includes(t.status) && <Section title="Receive at destination" description="Damaged and missing quantities create damage records for approval; they do not become available.">
        <form action={transferStepAction} className="grid gap-3 p-5">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="step" value="receive" />
          {lines.map((l, i) => { const open = Number(l.dq) - Number(l.rcv) - Number(l.dmg) - Number(l.mis); return open > 0 && (
            <div key={l.id} className="grid gap-2 md:grid-cols-4"><input type="hidden" name={`line[${i}].lineId`} value={l.id} /><p className="self-center text-sm font-semibold">{l.sku} {l.lot} · {open.toLocaleString('en-PK')} {l.base_unit} open</p>
              <Label>Received ({l.base_unit})<Input name={`line[${i}].received`} defaultValue={String(open)} inputMode="decimal" /></Label><Label>Damaged<Input name={`line[${i}].damaged`} inputMode="decimal" /></Label><Label>Missing<Input name={`line[${i}].missing`} inputMode="decimal" /></Label></div>); })}
          <div className="flex items-end gap-2"><Label>Received on<Input type="date" name="date" defaultValue={staff.today} /></Label><Button disabled={!staff.caps.operate}>Record receipt</Button></div>
        </form>
      </Section>}
    </>
  );
}

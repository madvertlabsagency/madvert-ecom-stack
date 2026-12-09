import { PrintButton } from '@/components/supply/print-button';
import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { REASON_CODES } from '@/modules/supply/stock';
import { Button, Input, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Qty, Section, StatusBadge } from '@/components/supply/ui';
import { enterCountAction, approveCountAction } from '../../actions';

export default async function Count({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => {
    const [c] = await tx`select c.*, w.code from supply.stock_counts c join supply.warehouses w on w.id = c.warehouse_id where c.id = ${id} and c.brand_id = ${staff.brand.id}`;
    if (!c) return null;
    const lines = await tx`select l.id, l.expected_qty::text e, l.counted_qty::text c, l.reason_code, i.sku, i.name, i.base_unit, lot.code as lot from supply.stock_count_lines l join supply.items i on i.id = l.item_id join supply.lots lot on lot.id = l.lot_id where l.count_id = ${id} order by i.sku, lot.code`;
    return { c, lines };
  });
  if (!d) notFound();
  const open = d.c.status === 'open';
  return (
    <>
      <PageHeader title={`${d.c.number} · ${d.c.code}`} description={<>Count sheet for available stock. <StatusBadge s={d.c.status} /> <PrintButton label="Print count sheet" /></>} />
      <Flash sp={sp} />
      <Section title="Count sheet" description="Quantities in base units (g, ml or pieces).">
        <form action={enterCountAction}>
          <input type="hidden" name="id" value={id} />
          <Table><thead><tr><Th>Item</Th><Th>Lot</Th><Th className="text-right">On record</Th><Th>Counted</Th><Th className="text-right">Difference</Th><Th>Reason</Th></tr></thead>
            <tbody>{d.lines.map((l, i) => { const diff = l.c === null ? null : Number(l.c) - Number(l.e); return (
              <tr key={l.id}><Td>{l.sku}<div className="text-[11px] text-muted">{l.name}</div></Td><Td className="text-xs">{l.lot}</Td><Td className="text-right"><Qty v={l.e} unit={l.base_unit} /></Td>
                <Td><input type="hidden" name={`line[${i}].lineId`} value={l.id} /><Input name={`line[${i}].counted`} defaultValue={l.c === null ? '' : String(Number(l.c))} inputMode="decimal" disabled={!open} className="w-28" /></Td>
                <Td className={`text-right ${diff ? 'font-bold text-bad' : ''}`}>{diff === null ? '—' : diff.toLocaleString('en-PK')}</Td>
                <Td><Select name={`line[${i}].reason`} defaultValue={l.reason_code ?? ''} disabled={!open}><option value="">—</option>{Object.entries(REASON_CODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Td></tr>); })}</tbody></Table>
          {open && <div className="p-5"><Button variant="outline" disabled={!staff.caps.operate}>Save counts</Button></div>}
        </form>
        {open && <form action={approveCountAction} className="border-t border-line p-5"><input type="hidden" name="id" value={id} /><Button disabled={!staff.caps.approve}>Approve and adjust differences</Button></form>}
      </Section>
    </>
  );
}

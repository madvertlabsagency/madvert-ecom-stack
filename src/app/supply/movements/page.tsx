import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { PageHeader, Table, Td, Th, Notice } from '@/components/ui';
import { Qty, Section, label } from '@/components/supply/ui';

export const metadata = { title: 'Stock movements' };
export default async function Movements({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const item = sp.item && /^[0-9a-f-]{36}$/.test(sp.item) ? sp.item : null;
  const { rows, mismatches } = await asUser(staff.userId, async (tx) => ({
    rows: await tx`select m.id, m.occurred_at, m.movement_type, m.bucket, m.quantity::text as qty, m.reason_code, m.ref_type, w.code as wh, l.code as lot, i.sku, i.base_unit, o.kind as op, p.email
      from supply.movements m join supply.items i on i.id = m.item_id join supply.warehouses w on w.id = m.warehouse_id join supply.lots l on l.id = m.lot_id join supply.operations o on o.id = m.operation_id left join core.profiles p on p.id = m.created_by
      where m.brand_id = ${staff.brand.id} and (${item}::uuid is null or m.item_id = ${item}::uuid) order by m.id desc limit 300`,
    mismatches: await tx`select count(*)::int n from supply.balance_mismatches(${staff.brand.id})`,
  }));
  return (
    <>
      <PageHeader title="Stock movements" description="The append-only stock ledger. Movements cannot be edited or deleted; corrections are new movements with a reason." />
      {mismatches[0]!.n === 0 ? <Notice tone="ok">Reconciliation check passed: every balance equals the sum of its movements.</Notice> : <Notice tone="bad">{mismatches[0]!.n} balances differ from the ledger. Contact support before recording more stock.</Notice>}
      <Section title={`Latest ${rows.length} movements`}>
        <Table><thead><tr><Th>#</Th><Th>When</Th><Th>Operation</Th><Th>Item</Th><Th>Warehouse</Th><Th>Lot</Th><Th>State</Th><Th className="text-right">Change</Th><Th>Reason</Th><Th>By</Th></tr></thead>
          <tbody>{rows.map((m) => <tr key={m.id}><Td className="text-xs text-muted">{m.id}</Td><Td className="whitespace-nowrap text-xs">{new Date(m.occurred_at).toLocaleString('en-PK', { timeZone: staff.brand.timezone })}</Td><Td>{label(m.movement_type)}<div className="text-[11px] text-muted">{m.op}</div></Td><Td>{m.sku}</Td><Td>{m.wh}</Td><Td className="text-xs">{m.lot}</Td><Td>{label(m.bucket)}</Td>
            <Td className={`text-right ${Number(m.qty) < 0 ? 'text-bad' : ''}`}>{Number(m.qty) > 0 ? '+' : ''}<Qty v={m.qty} unit={m.base_unit} /></Td><Td>{m.reason_code ?? '—'}</Td><Td className="text-xs">{m.email ?? 'system'}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

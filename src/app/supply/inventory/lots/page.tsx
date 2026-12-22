import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { PageHeader, Table, Td, Th, Badge } from '@/components/ui';
import { Qty, Section, StatusBadge, label } from '@/components/supply/ui';
import { addDays } from '@/modules/supply/planning';

export const metadata = { title: 'Lots and expiry' };
export default async function Lots({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const horizon = addDays(staff.today, 180);
  const rows = await asUser(staff.userId, (tx) => tx`select l.id, l.code, l.supplier_lot, l.expiry_date::text as expiry, l.qc_status, i.sku, i.name, i.base_unit, w.code as wh, b.bucket, b.quantity::text as qty, s.name as supplier
    from supply.balances b join supply.lots l on l.id = b.lot_id join supply.items i on i.id = b.item_id join supply.warehouses w on w.id = b.warehouse_id left join supply.suppliers s on s.id = l.supplier_id
    where b.brand_id = ${staff.brand.id} and b.quantity > 0 and (${sp.expiring ? horizon : null}::date is null or l.expiry_date <= ${horizon}) order by l.expiry_date nulls last, i.sku`);
  return (
    <>
      <PageHeader title={sp.expiring ? 'Expiring stock (next 180 days)' : 'All lots'} description="Alert thresholds: 180, 90, 60 and 30 days. Use the first-expiring lot first (FEFO)." />
      <Section title={`${rows.length} lot balances`}>
        <Table><thead><tr><Th>Item</Th><Th>Lot</Th><Th>Supplier</Th><Th>Warehouse</Th><Th>State</Th><Th>QC</Th><Th>Expiry</Th><Th className="text-right">Quantity</Th></tr></thead>
          <tbody>{rows.map((r, i) => { const days = r.expiry ? Math.round((Date.parse(r.expiry) - Date.parse(staff.today)) / 86400000) : null; return (
            <tr key={i}><Td>{r.sku}<div className="text-[11px] text-muted">{r.name}</div></Td><Td>{r.code}{r.supplier_lot && <div className="text-[11px] text-muted">{r.supplier_lot}</div>}</Td><Td>{r.supplier ?? '—'}</Td><Td>{r.wh}</Td><Td>{label(r.bucket)}</Td><Td><StatusBadge s={r.qc_status} /></Td>
              <Td>{r.expiry ?? '—'} {days !== null && <Badge tone={days < 0 ? 'bad' : days <= 30 ? 'bad' : days <= 90 ? 'warn' : 'neutral'}>{days < 0 ? 'Expired' : `${days} days`}</Badge>}</Td><Td className="text-right"><Qty v={r.qty} unit={r.base_unit} /></Td></tr>); })}</tbody></Table>
      </Section>
    </>
  );
}

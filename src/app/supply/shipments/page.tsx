import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { Badge, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Qty, Section, StatusBadge } from '@/components/supply/ui';
import { ReceiveForm } from './receive-form';

export const metadata = { title: 'Incoming shipments' };
export default async function Shipments({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => ({
    ships: await tx`select sh.id, sh.number, sh.status, sh.origin, sh.carrier, sh.tracking_number, sh.dispatched_on::text dd, sh.expected_arrival::text ea, p.id as po_id, p.number as po, s.name as supplier, w.code as wh
      from supply.shipments sh join supply.purchase_orders p on p.id = sh.purchase_order_id join supply.suppliers s on s.id = p.supplier_id join supply.warehouses w on w.id = sh.destination_warehouse_id
      where sh.brand_id = ${staff.brand.id} order by sh.status in ('received', 'cancelled'), sh.expected_arrival nulls last limit 100`,
    lines: await tx`select sl.id, sl.shipment_id, i.sku, i.base_unit, i.track_expiry, (sl.qty_dispatched - sl.qty_received - sl.qty_damaged - sl.qty_missing)::float8 as open, sl.qty_dispatched::text qd
      from supply.shipment_lines sl join supply.items i on i.id = sl.item_id where sl.brand_id = ${staff.brand.id}`,
    transfers: await tx`select t.id, t.number, t.status, t.expected_arrival::text ea, f.code as src, w.code as dst from supply.transfers t join supply.warehouses f on f.id = t.from_warehouse_id join supply.warehouses w on w.id = t.to_warehouse_id where t.brand_id = ${staff.brand.id} and t.status in ('dispatched', 'partially_received')`,
  }));
  const open = d.ships.filter((s) => ['in_transit', 'partially_received'].includes(s.status));
  return (
    <>
      <PageHeader title="Incoming shipments" description="Supplier dispatches on their way. Goods are not in your stock until you post a goods received note. Customer COD shipments are in Logistics, never here." />
      <Flash sp={sp} />
      {open.map((s) => (
        <Section key={s.id} id={s.number} title={`${s.number} · ${s.supplier}`} description={<>PO <a className="text-electric" href={`/supply/purchase-orders/${s.po_id}`}>{s.po}</a> · {s.origin ?? '—'} → {s.wh} · dispatched {s.dd} · expected {s.ea ?? '—'} {s.ea && s.ea < staff.today && <Badge tone="bad">Delayed</Badge>}{s.tracking_number ? ` · ${s.carrier ?? ''} ${s.tracking_number}` : ''}</>} action={<StatusBadge s={s.status} />}>
          <ReceiveForm shipmentId={s.id} back="/supply/shipments" today={staff.today} disabled={!staff.caps.operate} lines={d.lines.filter((l) => l.shipment_id === s.id).map((l) => ({ id: l.id, sku: l.sku, unit: l.base_unit, open: l.open, trackExpiry: l.track_expiry }))} />
        </Section>))}
      {open.length === 0 && <Section title="Nothing in transit from suppliers"><p className="p-5 text-sm text-muted">Record a dispatch on a purchase order when a supplier sends goods.</p></Section>}
      {d.transfers.length > 0 && <Section title="Own stock moving between warehouses">
        <Table><tbody>{d.transfers.map((t) => <tr key={t.id}><Td><a className="text-electric" href={`/supply/transfers/${t.id}`}>{t.number}</a></Td><Td>{t.src} → {t.dst}</Td><Td>expected {t.ea ?? '—'}</Td><Td><StatusBadge s={t.status} /></Td></tr>)}</tbody></Table>
      </Section>}
      <Section title="History">
        <Table><thead><tr><Th>Shipment</Th><Th>Supplier</Th><Th>To</Th><Th>Dispatched</Th><Th>Status</Th><Th>Lines</Th></tr></thead>
          <tbody>{d.ships.filter((s) => !open.includes(s)).map((s) => <tr key={s.id}><Td>{s.number}</Td><Td>{s.supplier}</Td><Td>{s.wh}</Td><Td>{s.dd}</Td><Td><StatusBadge s={s.status} /></Td>
            <Td className="text-xs">{d.lines.filter((l) => l.shipment_id === s.id).map((l) => <span key={l.id} className="mr-2">{l.sku} <Qty v={l.qd} unit={l.base_unit} /></span>)}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

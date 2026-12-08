import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { SETTLEMENT_CSV_HEADER } from '@/modules/track/csv';
import { Badge, Card, CardBody, CardHeader, Empty, LinkButton, PageHeader, Select, Button, Table, Td, Th } from '@/components/ui';
import { fmtDate, fmtMoney } from '@/lib/utils';
import { importSettlementAction } from './actions';
import { SettlementForm } from './import-form';

export const metadata = { title: 'COD reconciliation' };
const STATUSES = ['awaiting_delivery', 'pending', 'partially_settled', 'overdue', 'settled', 'discrepancy', 'not_applicable'];

export default async function Cod({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const status = STATUSES.includes(sp.status ?? '') ? sp.status! : null;
  const cur = staff.brand.currency;
  const { rows, totals, batches, conns } = await asUser(staff.userId, async (tx) => ({
    rows: await tx`select c.*, s.tracking_number, s.current_status, s.delivered_at, o.order_number, coalesce(cc.label, s.courier_name) as courier
                     from track.cod_settlements c join track.shipments s on s.id = c.shipment_id left join track.orders o on o.id = s.order_id
                     left join track.courier_connections cc on cc.id = s.courier_connection_id
                    where c.brand_id = ${staff.brand.id} and s.is_demo = false and (${status}::text is null or c.status = ${status})
                    order by c.updated_at desc limit 300`,
    totals: await tx`select c.status, count(*)::int as n, sum(c.expected_amount) as expected, sum(c.settled_amount) as settled, sum(c.outstanding_amount) as outstanding
                       from track.cod_settlements c join track.shipments s on s.id = c.shipment_id where c.brand_id = ${staff.brand.id} and s.is_demo = false group by 1`,
    batches: await tx`select * from track.settlement_batches where brand_id = ${staff.brand.id} order by created_at desc limit 20`,
    conns: await tx`select id, label from track.courier_connections where brand_id = ${staff.brand.id}`,
  }));
  return (
    <>
      <PageHeader title="COD reconciliation" description="Tracks what each courier owes you for cash-on-delivery parcels. A delivered parcel is never counted as paid until a payout statement (reference + date + lines) is imported. This is not a ledger: export to Finance OS."
        actions={<LinkButton size="sm" variant="outline" href={`/api/admin/export/cod?status=${status ?? ''}`}>Export for Finance OS (CSV)</LinkButton>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {STATUSES.map((s) => { const t = totals.find((x) => x.status === s); return (
          <a key={s} href={`/cod?status=${s}`}><Card className="p-3"><p className="text-[11px] font-semibold capitalize text-muted">{s.replace(/_/g, ' ')}</p><p className="text-lg font-extrabold">{t?.n ?? 0}</p><p className="text-xs text-muted">{fmtMoney(s === 'settled' ? t?.settled : t?.outstanding ?? 0, cur)}</p></Card></a>); })}
      </div>
      <Card className="mb-4"><CardHeader title="Import a courier payout statement" description={`CSV header: ${SETTLEMENT_CSV_HEADER}. Re-importing the same payout reference overwrites its lines; it never double counts.`} /><CardBody><SettlementForm action={importSettlementAction} connections={conns.map((c) => ({ id: c.id, label: c.label }))} /></CardBody></Card>
      <form className="mb-3 flex gap-2"><Select name="status" defaultValue={status ?? ''} className="w-56"><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</Select><Button size="sm" variant="outline">Filter</Button></form>
      <Card className="mb-4">
        {rows.length === 0 ? <Empty title="No COD shipments">COD expectations are created automatically for Shopify orders paid with Cash on Delivery, or for manual shipments with a COD amount.</Empty> : (
          <Table>
            <thead><tr><Th>Order</Th><Th>Courier</Th><Th>Delivered</Th><Th>Expected</Th><Th>Charges</Th><Th>Deductions</Th><Th>Settled</Th><Th>Outstanding</Th><Th>Reference</Th><Th>Due</Th><Th>Status</Th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <Td><a className="text-electric" href={`/shipments/${r.shipment_id}`}>{r.order_number ?? r.tracking_number}</a></Td><Td>{r.courier ?? '—'}</Td>
                <Td className="text-xs">{fmtDate(r.delivered_at, staff.brand.timezone, false)}</Td><Td>{fmtMoney(r.expected_amount, cur)}</Td><Td>{fmtMoney(r.courier_charges, cur)}</Td>
                <Td>{fmtMoney(r.deductions, cur)}</Td><Td>{fmtMoney(r.settled_amount, cur)}</Td><Td className="font-semibold">{fmtMoney(r.outstanding_amount, cur)}</Td>
                <Td className="text-xs">{r.settlement_reference ?? '—'}</Td><Td className="text-xs">{r.expected_settlement_date ? String(r.expected_settlement_date).slice(0, 10) : '—'}</Td>
                <Td><Badge tone={r.status === 'settled' ? 'ok' : ['overdue', 'discrepancy'].includes(r.status) ? 'bad' : 'warn'}>{String(r.status).replace(/_/g, ' ')}</Badge>
                  {r.status === 'discrepancy' && <span className="block text-xs text-red-600">{fmtMoney(r.discrepancy_amount, cur)} vs expected</span>}</Td>
              </tr>))}</tbody>
          </Table>
        )}
      </Card>
      <Card><CardHeader title="Settlement reports (payout batches)" />
        <Table><thead><tr><Th>Imported</Th><Th>Reference</Th><Th>Payout date</Th><Th>Lines</Th><Th>Gross COD</Th><Th>Charges</Th><Th>Net</Th><Th>Evidence</Th></tr></thead>
          <tbody>{batches.map((b) => <tr key={b.id}><Td className="text-xs">{fmtDate(b.created_at, staff.brand.timezone)}</Td><Td>{b.reference}</Td><Td>{b.settled_on ? String(b.settled_on).slice(0, 10) : '—'}</Td><Td>{b.line_count}</Td><Td>{fmtMoney(b.gross_amount, cur)}</Td><Td>{fmtMoney(b.charges_amount, cur)}</Td><Td>{fmtMoney(b.net_amount, cur)}</Td><Td className="text-xs">{b.evidence_path ? 'Stored' : '—'}</Td></tr>)}
            {batches.length === 0 && <tr><Td colSpan={8} className="text-center text-xs text-muted">No payout statements imported yet.</Td></tr>}</tbody></Table>
      </Card>
    </>
  );
}

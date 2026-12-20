import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { Badge, Button, Card, Empty, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { StatusBadge } from '@/components/admin/status-badge';
import { fmtDate } from '@/lib/utils';
import { updateException } from '../ops-actions';

export const metadata = { title: 'Delivery exceptions' };
const KINDS = ['delayed', 'failed_attempt', 'address_issue', 'customer_unavailable', 'returning', 'returned', 'lost', 'damaged', 'stale_tracking', 'unmapped_status', 'courier_api_error', 'cod_overdue'];

export default async function Exceptions({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const status = sp.status ?? 'open';
  const kind = KINDS.includes(sp.kind ?? '') ? sp.kind! : null;
  const rows = await asUser(staff.userId, (tx) => tx`
    select e.*, s.current_status, s.tracking_number, o.order_number from track.shipment_exceptions e
      join track.shipments s on s.id = e.shipment_id left join track.orders o on o.id = s.order_id
     where e.brand_id = ${staff.brand.id} and (${status} = 'all' or e.status = ${status}) and (${kind}::text is null or e.kind = ${kind}) and s.is_demo = false
     order by case e.severity when 'critical' then 0 when 'warning' then 1 else 2 end, e.opened_at desc limit 300`);
  return (
    <>
      <PageHeader title="Delivery exceptions and tasks" description="Opened automatically by the automation rules (failed attempts, returns, SLA breaches, stale tracking, unmapped courier statuses, COD overdue). Resolve them here." />
      <form className="mb-4 flex flex-wrap gap-2">
        <Select name="status" defaultValue={status} className="w-40"><option value="open">Open</option><option value="acknowledged">Acknowledged</option><option value="resolved">Resolved</option><option value="all">All</option></Select>
        <Select name="kind" defaultValue={kind ?? ''} className="w-52"><option value="">All types</option>{KINDS.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}</Select>
        <Button size="sm" variant="outline">Filter</Button>
      </form>
      <Card>
        {rows.length === 0 ? <Empty title="Nothing needs attention">No exceptions match this filter.</Empty> : (
          <Table>
            <thead><tr><Th>Opened</Th><Th>Type</Th><Th>Shipment</Th><Th>Now</Th><Th>Message</Th><Th>Task</Th><Th>Action</Th></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <Td className="whitespace-nowrap text-xs">{fmtDate(e.opened_at, staff.brand.timezone)}</Td>
                  <Td><Badge tone={e.severity === 'critical' ? 'bad' : 'warn'}>{String(e.kind).replace(/_/g, ' ')}</Badge></Td>
                  <Td><a className="text-electric" href={`/shipments/${e.shipment_id}`}>{e.order_number ?? e.tracking_number ?? 'Shipment'}</a></Td>
                  <Td><StatusBadge status={e.current_status} /></Td>
                  <Td className="max-w-md text-xs">{e.message}{e.resolution_note && <span className="block text-muted">Note: {e.resolution_note}</span>}</Td>
                  <Td className="text-xs">{e.task_type ?? '—'}</Td>
                  <Td>
                    <form action={updateException} className="flex gap-1">
                      <input type="hidden" name="id" value={e.id} />
                      {e.status === 'open' && <Button size="sm" variant="outline" name="status" value="acknowledged">Acknowledge</Button>}
                      {e.status !== 'resolved' ? <Button size="sm" name="status" value="resolved">Resolve</Button> : <Button size="sm" variant="ghost" name="status" value="open">Reopen</Button>}
                    </form>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

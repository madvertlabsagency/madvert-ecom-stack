import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { listShipments } from '@/modules/track/shipment-queries';
import { courierOptions } from '@/modules/track/admin-queries';
import { VIEWS } from '@/modules/track/status';
import { Badge, Card, Empty, LinkButton, PageHeader, Table, Td, Th } from '@/components/ui';
import { FilterBar } from '@/components/admin/filters';
import { StatusBadge } from '@/components/admin/status-badge';
import { fmtDate, param } from '@/lib/utils';

export const metadata = { title: 'Shipments' };

export default async function Shipments({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const view = VIEWS[sp.view ?? ''] ? sp.view! : 'all';
  const page = Math.max(Number(sp.page ?? 1) || 1, 1);
  const from = sp.from ? new Date(`${sp.from}T00:00:00+05:00`) : null;
  const to = sp.to ? new Date(`${sp.to}T23:59:59.999+05:00`) : null;
  const { list, couriers } = await asUser(staff.userId, async (tx) => ({
    list: await listShipments(tx, { brandId: staff.brand.id, view, q: sp.q, courier: sp.courier, city: sp.city, status: sp.status, from, to, page, includeDemo: sp.demo === '1' }),
    couriers: await courierOptions(tx, staff.brand.id),
  }));
  const qs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== 'page') as [string, string][]);
  const pages = Math.max(Math.ceil(list.total / list.size), 1);
  const tz = staff.brand.timezone;
  return (
    <>
      <PageHeader title={VIEWS[view]!.title} description={`${list.total} shipment${list.total === 1 ? '' : 's'} match.`}
        actions={<>
          <LinkButton variant="outline" size="sm" href={`/api/admin/export/shipments?${qs.toString()}`}>Export CSV</LinkButton>
          <LinkButton variant="outline" size="sm" href="/import">Import CSV</LinkButton>
          <LinkButton size="sm" href="/shipments/new">New shipment</LinkButton>
        </>} />
      <nav className="mb-3 flex flex-wrap gap-1" aria-label="Shipment views">
        {Object.entries(VIEWS).map(([k, v]) => (
          <a key={k} href={`/shipments?view=${k}`} className={`rounded-full px-3 py-1 text-xs font-semibold ${k === view ? 'bg-navy text-white dark:bg-electric dark:text-navy' : 'border border-line bg-surface'}`}>{v.title}</a>
        ))}
      </nav>
      <FilterBar sp={{ ...sp, view }} couriers={couriers} show={['q', 'date', 'courier', 'city', 'status']} />
      <Card>
        {list.rows.length === 0 ? (
          <Empty title="No shipments here yet">
            Shipments appear when Shopify orders are imported, when you <a className="underline" href="/shipments/new">create one manually</a>, or when you <a className="underline" href="/import">import a CSV</a>.
          </Empty>
        ) : (
          <Table>
            <thead><tr><Th>Order</Th><Th>Tracking</Th><Th>Courier</Th><Th>Status</Th><Th>City</Th><Th>Last change</Th><Th>Attempts</Th><Th>Created</Th></tr></thead>
            <tbody>
              {list.rows.map((s) => (
                <tr key={s.id} className="hover:bg-canvas">
                  <Td><a className="font-semibold text-electric" href={`/shipments/${s.id}`}>{s.order_number ?? 'No order'}</a>{s.is_demo && <Badge tone="demo" className="ml-2">Demo</Badge>}</Td>
                  <Td className="font-mono text-xs">{s.tracking_number ?? <span className="text-muted">Not assigned</span>}</Td>
                  <Td>{s.connection_label ?? s.courier_name ?? s.provider_code}</Td>
                  <Td><StatusBadge status={s.current_status} />{s.open_exceptions > 0 && <Badge tone="warn" className="ml-1">{s.open_exceptions} open</Badge>}</Td>
                  <Td>{s.city ?? '—'}</Td>
                  <Td className="whitespace-nowrap text-xs">{fmtDate(s.current_status_at, tz)}</Td>
                  <Td>{s.delivery_attempts}</Td>
                  <Td className="whitespace-nowrap text-xs">{fmtDate(s.created_at, tz)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm" aria-label="Pagination">
          <span className="text-muted">Page {page} of {pages}</span>
          <span className="flex gap-2">
            {page > 1 && <LinkButton variant="outline" size="sm" href={`?${qs.toString()}&page=${page - 1}`}>Previous</LinkButton>}
            {page < pages && <LinkButton variant="outline" size="sm" href={`?${qs.toString()}&page=${page + 1}`}>Next</LinkButton>}
          </span>
        </nav>
      )}
      <p className="sr-only">{param(sp, 'q')}</p>
    </>
  );
}

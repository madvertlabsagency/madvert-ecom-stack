import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { dashboard } from '@/modules/track/analytics';
import { ADAPTERS } from '@/modules/track/couriers/registry';
import { Badge, Card, CardHeader, PageHeader, Table, Td, Th } from '@/components/ui';
import { ConnBadge } from '@/components/admin/status-badge';
import { FilterBar } from '@/components/admin/filters';
import { dateRange, pct } from '@/lib/utils';

export const metadata = { title: 'Courier partners' };

export default async function Couriers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const r = dateRange(sp, staff.brand.timezone);
  const { perf, providers, conns } = await asUser(staff.userId, async (tx) => ({
    perf: (await dashboard(tx, { brandId: staff.brand.id, tz: staff.brand.timezone, from: r.from, to: r.to, city: sp.city })).byCourier,
    providers: await tx`select * from track.courier_providers order by case integration_status when 'available' then 0 when 'awaiting_documentation' then 1 else 2 end, name`,
    conns: await tx`select provider_code, label, status from track.courier_connections where brand_id = ${staff.brand.id}`,
  }));
  return (
    <>
      <PageHeader title="Courier partners" description="Performance of each courier on your shipments, and the integration status of every supported provider." />
      <FilterBar sp={sp} show={['date', 'city']} />
      <Card className="mb-4">
        <CardHeader title="Performance comparison" description="Cohort: shipments created in the period. Rates use the definitions on the Analytics page." />
        <Table>
          <thead><tr><Th>Courier</Th><Th>Shipments</Th><Th>Delivered</Th><Th>Failed now</Th><Th>Return to origin</Th><Th>Avg transit days</Th><Th>First attempt</Th><Th>Success rate</Th></tr></thead>
          <tbody>
            {perf.map((c) => (
              <tr key={c.courier}><Td className="font-semibold">{c.courier}</Td><Td>{c.shipments}</Td><Td>{c.delivered}</Td><Td>{c.failed}</Td><Td>{c.rto}</Td><Td>{c.avg_days ?? '—'}</Td>
                <Td>{pct(c.first_attempt_rate)}</Td><Td>{pct(c.delivered + c.rto ? c.delivered / (c.delivered + c.rto) : null)}</Td></tr>
            ))}
            {perf.length === 0 && <tr><Td colSpan={8} className="text-center text-xs text-muted">No shipments in this period.</Td></tr>}
          </tbody>
        </Table>
      </Card>
      <Card>
        <CardHeader title="Provider registry" description="Candidate integrations. A provider only gets API capabilities once its official documentation is supplied and the adapter is built and verified." />
        <Table>
          <thead><tr><Th>Provider</Th><Th>Integration</Th><Th>Capabilities</Th><Th>Your connections</Th><Th>Notes</Th></tr></thead>
          <tbody>
            {providers.map((p) => (
              <tr key={p.code}>
                <Td className="font-semibold">{p.name}</Td>
                <Td><Badge tone={p.integration_status === 'available' ? 'ok' : p.integration_status === 'awaiting_documentation' ? 'warn' : 'neutral'}>{String(p.integration_status).replace('_', ' ')}</Badge></Td>
                <Td className="text-xs">{(ADAPTERS[p.code]?.capabilities ?? []).join(', ') || 'Manual updates and CSV only'}</Td>
                <Td className="text-xs">{conns.filter((c) => c.provider_code === p.code).map((c) => <span key={c.label} className="mr-2">{c.label} <ConnBadge status={c.status} /></span>)}</Td>
                <Td className="text-xs text-muted">{p.notes}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}

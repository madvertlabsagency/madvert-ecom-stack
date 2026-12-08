import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { dashboard, METRIC_DEFINITIONS } from '@/modules/track/analytics';
import { courierOptions } from '@/modules/track/admin-queries';
import { Card, CardBody, CardHeader, PageHeader, Table, Td, Th } from '@/components/ui';
import { FilterBar } from '@/components/admin/filters';
import { CityChart, VolumeChart } from '@/components/admin/charts';
import { dateRange, fmtMoney, pct } from '@/lib/utils';

export const metadata = { title: 'Shipment analytics' };

export default async function Analytics({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const r = dateRange(sp, staff.brand.timezone);
  const { d, couriers, org } = await asUser(staff.userId, async (tx) => ({
    d: await dashboard(tx, { brandId: staff.brand.id, tz: staff.brand.timezone, from: r.from, to: r.to, courier: sp.courier, city: sp.city, status: sp.status }),
    couriers: await courierOptions(tx, staff.brand.id),
    // Consolidated organization view: one row per brand the user can see (RLS-scoped).
    org: await tx`select b.name, count(s.id)::int as shipments, count(s.id) filter (where s.current_status = 'delivered')::int as delivered,
                         count(s.id) filter (where s.current_status in ('return_requested','returning_to_origin','returned_to_origin'))::int as rto
                    from core.brands b left join track.shipments s on s.brand_id = b.id and s.created_at >= ${r.from} and s.created_at < ${r.to} and s.is_demo = false
                   where b.organization_id = ${staff.brand.organization_id} group by b.name order by b.name`,
  }));
  const k = d.kpis;
  const fmt = (key: string) => key.endsWith('_rate') ? pct(k[key]) : key.endsWith('cod') || key === 'courier_cost_per_delivery' ? fmtMoney(k[key], staff.brand.currency) : key === 'avg_delivery_days' ? (k[key] === null ? '—' : `${k[key]} days`) : String(k[key] ?? 0);
  const drill: Record<string, string> = { awaiting_fulfillment: '/shipments?view=awaiting', in_transit: '/shipments?view=in_transit', out_for_delivery: '/shipments?view=out_for_delivery', delivered: '/shipments?view=delivered', failed_attempts: '/shipments?view=failed', rto: '/shipments?view=rto', delayed: '/exceptions?kind=delayed', pending_cod: '/cod?status=pending', overdue_cod: '/cod?status=overdue' };
  return (
    <>
      <PageHeader title="Shipment analytics" description={`Reporting period: shipments created ${r.fromStr} to ${r.toStr} (${r.tz}). Demo data excluded.`} />
      <FilterBar sp={sp} couriers={couriers} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card><CardHeader title="Volume over time" /><CardBody><VolumeChart data={d.daily as never} /></CardBody></Card>
        <Card><CardHeader title="Volume by city" /><CardBody><CityChart data={d.byCity as never} /></CardBody></Card>
      </div>
      <Card className="mt-4">
        <CardHeader title="Metrics and definitions" description="Each metric with its exact definition, numerator/denominator and a drill-down." />
        <Table><thead><tr><Th>Metric</Th><Th>Value</Th><Th>Definition</Th><Th></Th></tr></thead>
          <tbody>{Object.entries(METRIC_DEFINITIONS).map(([key, def]) => (
            <tr key={key}><Td className="font-semibold">{key.replace(/_/g, ' ')}</Td><Td>{fmt(key)}</Td><Td className="text-xs text-muted">{def}</Td><Td>{drill[key] && <a className="text-xs text-electric underline" href={drill[key]}>View</a>}</Td></tr>))}</tbody></Table>
      </Card>
      <Card className="mt-4">
        <CardHeader title="Organization consolidated view" description="All brands in this organization that you can access." />
        <Table><thead><tr><Th>Brand</Th><Th>Shipments</Th><Th>Delivered</Th><Th>Return to origin</Th></tr></thead>
          <tbody>{org.map((o) => <tr key={o.name}><Td>{o.name}</Td><Td>{o.shipments}</Td><Td>{o.delivered}</Td><Td>{o.rto}</Td></tr>)}</tbody></Table>
      </Card>
    </>
  );
}

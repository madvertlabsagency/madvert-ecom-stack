import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { dashboard, METRIC_DEFINITIONS } from '@/modules/track/analytics';
import { courierOptions } from '@/modules/track/admin-queries';
import { Card, CardBody, CardHeader, Notice, PageHeader, Table, Td, Th, Badge } from '@/components/ui';
import { FilterBar } from '@/components/admin/filters';
import { CityChart, VolumeChart } from '@/components/admin/charts';
import { dateRange, fmtMoney, pct } from '@/lib/utils';

export const metadata = { title: 'Overview' };

export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const r = dateRange(sp, staff.brand.timezone);
  const { data, couriers, demoCount, setup } = await asUser(staff.userId, async (tx) => ({
    data: await dashboard(tx, { brandId: staff.brand.id, tz: staff.brand.timezone, from: r.from, to: r.to, courier: sp.courier, city: sp.city, status: sp.status, includeDemo: sp.demo === '1' }),
    couriers: await courierOptions(tx, staff.brand.id),
    demoCount: Number((await tx`select count(*)::int n from track.shipments where brand_id = ${staff.brand.id} and is_demo`)[0]!.n),
    setup: (await tx`select (select count(*) from core.stores where brand_id = ${staff.brand.id} and status = 'verified')::int as stores`)[0]!,
  }));
  const k = data.kpis;
  const cur = staff.brand.currency;
  const tiles: [string, string, string, string?][] = [
    ['Total orders', String(k.total_orders ?? 0), 'total_orders'],
    ['Total shipments', String(k.total_shipments ?? 0), 'total_shipments'],
    ['Awaiting fulfillment', String(k.awaiting_fulfillment ?? 0), 'awaiting_fulfillment', '/shipments?view=awaiting'],
    ['In transit', String(k.in_transit ?? 0), 'in_transit', '/shipments?view=in_transit'],
    ['Out for delivery', String(k.out_for_delivery ?? 0), 'out_for_delivery', '/shipments?view=out_for_delivery'],
    ['Delivered', String(k.delivered ?? 0), 'delivered', '/shipments?view=delivered'],
    ['Failed attempts', String(k.failed_attempts ?? 0), 'failed_attempts', '/shipments?view=failed'],
    ['Delayed', String(k.delayed ?? 0), 'delayed', '/exceptions?kind=delayed'],
    ['Return to origin', String(k.rto ?? 0), 'rto', '/shipments?view=rto'],
    ['Pending COD', `${fmtMoney(k.pending_cod, cur)} · ${k.pending_cod_count ?? 0}`, 'pending_cod', '/cod?status=pending'],
    ['Overdue COD', `${fmtMoney(k.overdue_cod, cur)} · ${k.overdue_cod_count ?? 0}`, 'overdue_cod', '/cod?status=overdue'],
    ['Avg delivery time', k.avg_delivery_days === null ? '—' : `${k.avg_delivery_days} days`, 'avg_delivery_days'],
    ['Delivery success', pct(k.delivery_success_rate), 'delivery_success_rate'],
    ['First-attempt delivery', pct(k.first_attempt_rate), 'first_attempt_rate'],
    ['RTO rate', pct(k.rto_rate), 'rto_rate'],
    ['Courier cost / delivery', fmtMoney(k.courier_cost_per_delivery, cur), 'courier_cost_per_delivery'],
  ];
  return (
    <>
      <PageHeader title={`${staff.brand.name} control tower`} description={`Shipments created ${r.fromStr} to ${r.toStr}. Every number is computed from stored records; hover a tile for its definition.`} />
      {setup.stores === 0 && <Notice tone="warn">No verified Shopify store yet. Numbers only include manual and CSV shipments. <a className="underline" href="/setup">Open the setup wizard</a>.</Notice>}
      {demoCount > 0 && <Notice tone="info">{demoCount} clearly labelled demo shipments exist for this brand. They are excluded unless you add <code>demo=1</code>. <a className="underline" href={`?demo=${sp.demo === '1' ? '0' : '1'}`}>{sp.demo === '1' ? 'Hide' : 'Show'} demo data</a>{sp.demo === '1' && <Badge tone="demo" className="ml-2">Including demo data</Badge>}</Notice>}
      <FilterBar sp={sp} couriers={couriers} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {tiles.map(([label, value, key, href]) => {
          const inner = <><p className="text-[11px] font-semibold text-muted">{label}</p><p className="mt-1 text-lg font-extrabold">{value}</p></>;
          return <Card key={key} className="p-3" title={METRIC_DEFINITIONS[key]}>{href ? <a href={href}>{inner}</a> : inner}</Card>;
        })}
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card><CardHeader title="Daily shipment volume" description="Shipments created per day; delivered line counts those created that day which are delivered now." /><CardBody><VolumeChart data={data.daily as never} /></CardBody></Card>
        <Card><CardHeader title="Shipment volume by city" description="Top 15 destination cities in the cohort." /><CardBody><CityChart data={data.byCity as never} /></CardBody></Card>
      </div>
      <Card className="mt-4">
        <CardHeader title="Courier performance comparison" description="Per courier over the same cohort. First-attempt rate = delivered without a failed attempt ÷ delivered." />
        <Table>
          <thead><tr><Th>Courier</Th><Th>Shipments</Th><Th>Delivered</Th><Th>Failed now</Th><Th>RTO</Th><Th>Avg days</Th><Th>First attempt</Th></tr></thead>
          <tbody>
            {data.byCourier.map((c) => (
              <tr key={String(c.courier)}><Td>{String(c.courier)}</Td><Td>{c.shipments}</Td><Td>{c.delivered}</Td><Td>{c.failed}</Td><Td>{c.rto}</Td><Td>{c.avg_days ?? '—'}</Td><Td>{pct(c.first_attempt_rate)}</Td></tr>
            ))}
            {data.byCourier.length === 0 && <tr><Td colSpan={7} className="text-center text-muted">No shipments match these filters.</Td></tr>}
          </tbody>
        </Table>
      </Card>
    </>
  );
}

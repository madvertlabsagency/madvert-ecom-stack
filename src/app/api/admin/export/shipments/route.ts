import { getStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { listShipments } from '@/modules/track/shipment-queries';
import { toCsv } from '@/modules/track/csv';

export const dynamic = 'force-dynamic';

/** CSV export of the current shipment view (RLS-scoped; no contact details). */
export async function GET(req: Request) {
  const staff = await getStaff();
  if (!staff?.brand) return new Response('Unauthorized', { status: 401 });
  const sp = Object.fromEntries(new URL(req.url).searchParams);
  const from = sp.from ? new Date(`${sp.from}T00:00:00+05:00`) : null;
  const to = sp.to ? new Date(`${sp.to}T23:59:59.999+05:00`) : null;
  const list = await asUser(staff.userId, (tx) => listShipments(tx, { brandId: staff.brand!.id, view: sp.view, q: sp.q, courier: sp.courier, city: sp.city, status: sp.status, from, to, page: 1, pageSize: 5000, includeDemo: sp.demo === '1' }));
  const csv = toCsv(['order_number', 'tracking_number', 'courier', 'status', 'status_at', 'city', 'attempts', 'dispatched_at', 'delivered_at', 'created_at', 'demo'],
    list.rows.map((s) => [s.order_number, s.tracking_number, s.connection_label ?? s.courier_name ?? s.provider_code, s.current_status,
      s.current_status_at?.toISOString?.(), s.city, s.delivery_attempts, s.dispatched_at?.toISOString?.(), s.delivered_at?.toISOString?.(), s.created_at?.toISOString?.(), s.is_demo ? 'yes' : '']));
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="shipments-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
}

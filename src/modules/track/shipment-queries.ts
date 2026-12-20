import type { Tx } from '@/core/db';
import { VIEWS } from './status';

export interface ListParams { brandId: string; view?: string; q?: string; courier?: string; city?: string; status?: string; from?: Date | null; to?: Date | null; page?: number; pageSize?: number; includeDemo?: boolean }

export async function listShipments(tx: Tx, p: ListParams) {
  const statuses = VIEWS[p.view ?? 'all']?.statuses ?? null;
  const q = p.q?.trim() ? `%${p.q.trim().toLowerCase()}%` : null;
  const size = Math.min(p.pageSize ?? 50, 5000);
  const offset = Math.max((p.page ?? 1) - 1, 0) * size;
  const where = tx`
    s.brand_id = ${p.brandId}
    and (${statuses}::text[] is null or s.current_status = any(${statuses}::text[]))
    and (${p.status || null}::text is null or s.current_status = ${p.status || null})
    and (${p.courier || null}::text is null or s.provider_code = ${p.courier || null} or s.courier_connection_id::text = ${p.courier || null})
    and (${p.city || null}::text is null or lower(coalesce(s.ship_city, o.ship_city)) = lower(${p.city || null}))
    and (${p.from ?? null}::timestamptz is null or s.created_at >= ${p.from ?? null})
    and (${p.to ?? null}::timestamptz is null or s.created_at < ${p.to ?? null})
    and (${q}::text is null or lower(coalesce(o.order_number, '')) like ${q} or lower(coalesce(s.tracking_number, '')) like ${q}
         or lower(coalesce(s.ship_city, o.ship_city, '')) like ${q} or lower(coalesce(s.courier_name, '')) like ${q})
    and (s.is_demo = false or ${p.includeDemo ?? false})`;
  const rows = await tx`
    select s.id, s.tracking_number, s.current_status, s.current_status_at, s.provider_code, s.courier_name, s.created_at, s.dispatched_at,
           s.delivered_at, s.delivery_attempts, s.estimated_delivery_at, s.last_courier_update_at, s.is_demo, s.cod_amount,
           coalesce(s.ship_city, o.ship_city) as city, o.order_number, cc.label as connection_label,
           (select count(*) from track.shipment_exceptions e where e.shipment_id = s.id and e.status <> 'resolved')::int as open_exceptions
      from track.shipments s left join track.orders o on o.id = s.order_id
      left join track.courier_connections cc on cc.id = s.courier_connection_id
     where ${where}
     order by s.created_at desc limit ${size} offset ${offset}`;
  const [c] = await tx`select count(*)::int as n from track.shipments s left join track.orders o on o.id = s.order_id where ${where}`;
  return { rows: [...rows], total: Number(c?.n ?? 0), size };
}

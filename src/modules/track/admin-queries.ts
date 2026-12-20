import type { Tx } from '@/core/db';

export async function courierOptions(tx: Tx, brandId: string) {
  const conns = await tx`select id, label from track.courier_connections where brand_id = ${brandId} order by label`;
  const provs = await tx`select distinct s.provider_code, coalesce(p.name, s.provider_code) as name from track.shipments s
                          join track.courier_providers p on p.code = s.provider_code where s.brand_id = ${brandId}`;
  return [
    ...provs.map((p) => ({ value: p.provider_code as string, label: p.name as string })),
    ...conns.map((c) => ({ value: c.id as string, label: `Connection: ${c.label}` })),
  ];
}

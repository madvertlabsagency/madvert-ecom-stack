import type { Tx } from '@/core/db';
import { recordEvent } from './events';
import type { Status } from './status';

/**
 * Clearly labelled demo fixtures (is_demo = true, order numbers start with DEMO-). Excluded from analytics,
 * notifications, write-back and customer lookups. Remove with "Clear demo data".
 */
const CITIES = ['Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan'];
const FLOWS: Status[][] = [
  ['confirmed'],
  ['confirmed', 'packed'],
  ['confirmed', 'packed', 'picked_up', 'in_transit'],
  ['confirmed', 'packed', 'picked_up', 'in_transit', 'out_for_delivery'],
  ['confirmed', 'packed', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered'],
  ['confirmed', 'packed', 'picked_up', 'in_transit', 'out_for_delivery', 'delivery_attempted'],
  ['confirmed', 'packed', 'picked_up', 'in_transit', 'out_for_delivery', 'delivery_attempted', 'out_for_delivery', 'delivered'],
  ['confirmed', 'packed', 'picked_up', 'in_transit', 'out_for_delivery', 'delivery_attempted', 'returning_to_origin', 'returned_to_origin'],
  ['confirmed', 'packed', 'picked_up', 'in_transit', 'delivery_delayed'],
  ['confirmed', 'packed', 'picked_up', 'in_transit', 'out_for_delivery', 'address_issue'],
];

export async function seedDemo(tx: Tx, brandId: string): Promise<number> {
  let n = 0;
  for (let i = 0; i < 24; i++) {
    const flow = FLOWS[i % FLOWS.length]!;
    const city = CITIES[i % CITIES.length]!;
    const provider = ['manual', 'generic', 'shopify'][i % 3]!;
    const start = new Date(Date.now() - (2 + (i % 12)) * 86400000);
    const [o] = await tx`insert into track.orders (brand_id, source, external_id, order_number, customer_first_name, ship_city, currency, total_amount, is_cod, placed_at, is_demo)
                         values (${brandId}, 'demo', ${`demo-${i}`}, ${`DEMO-${1001 + i}`}, 'Demo', ${city}, 'PKR', ${2999 + (i % 3) * 1000}, ${i % 2 === 0}, ${start}, true)
                         on conflict (brand_id, source, external_id) do nothing returning id, total_amount, is_cod`;
    if (!o) continue;
    const [s] = await tx`insert into track.shipments (brand_id, order_id, provider_code, courier_name, tracking_number, ship_city, cod_amount, is_demo, created_by, created_at, current_status_at)
                         values (${brandId}, ${o.id}, ${provider}, ${['Demo Courier A', 'Demo Courier B', 'Demo Courier C'][i % 3]}, ${`DEMO${100000 + i}`}, ${city},
                                 ${o.is_cod ? o.total_amount : null}, true, 'demo', ${start}, ${start}) returning id`;
    if (o.is_cod) await tx`insert into track.cod_settlements (brand_id, shipment_id, expected_amount, status) values (${brandId}, ${s!.id}, ${o.total_amount}, 'awaiting_delivery')`;
    for (const [k, st] of flow.entries()) {
      await recordEvent(tx, { brandId, shipmentId: s!.id, source: 'demo', providerCode: 'manual', canonicalStatus: st,
        description: 'Demo event', location: k > 2 ? city : 'Lahore warehouse', occurredAt: new Date(start.getTime() + (k + 1) * 9 * 3600000) });
    }
    n++;
  }
  return n;
}

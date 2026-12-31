import type { Tx } from '@/core/db';
import { recordEvent } from '../events';
import { isCodGateway, verificationFields, type FulfillmentInput, type OrderInput } from './mapping';

export interface SyncResult { orderId: string; skipped?: 'stale'; shipmentsCreated: number; eventsApplied: number }

const ts = (s: string | null | undefined) => (s ? new Date(s) : null);

/** Find the courier connection whose Shopify tracking-company names include this company. */
async function resolveCourier(tx: Tx, brandId: string, company: string | null) {
  if (company) {
    const [c] = await tx`
      select cc.id, cc.provider_code, cc.label from track.courier_connections cc
       where cc.brand_id = ${brandId} and cc.status <> 'disabled'
         and exists (select 1 from unnest(cc.shopify_company_names) n where lower(n) = lower(${company}))
       limit 1`;
    if (c) return { connectionId: c.id as string, providerCode: c.provider_code as string, courierName: company };
  }
  return { connectionId: null, providerCode: 'shopify', courierName: company };
}

/**
 * Idempotent upsert of a Shopify order with its items, fulfillments and one shipment per tracking number.
 * Safe to call for every webhook and every import page: unique keys prevent duplicates, and payloads older
 * than what we stored are ignored.
 */
export async function upsertShopifyOrder(tx: Tx, brandId: string, storeId: string | null, o: OrderInput): Promise<SyncResult> {
  const [prev] = await tx`select id, shopify_updated_at from track.orders where brand_id = ${brandId} and source = 'shopify' and external_id = ${o.externalId} for update`;
  const updatedAt = ts(o.updatedAt);
  if (prev && prev.shopify_updated_at && updatedAt && updatedAt < new Date(prev.shopify_updated_at)) {
    return { orderId: prev.id, skipped: 'stale', shipmentsCreated: 0, eventsApplied: 0 };
  }

  const v = verificationFields(o);
  const isCod = isCodGateway(o.gateways);
  const orderStatus = o.cancelledAt ? 'cancelled' : o.closedAt ? 'closed' : 'open';
  const [row] = await tx`
    insert into track.orders (brand_id, store_id, source, external_id, order_number, shopify_customer_id, customer_first_name,
      email_hash, phone_hash, phone_last4, contact_email, contact_phone, marketing_consent, ship_city, ship_province, ship_country, currency,
      total_amount, payment_gateway, is_cod, financial_status, fulfillment_status, order_status, cancelled_at, placed_at, shopify_updated_at, amounts)
    values (${brandId}, ${storeId}, 'shopify', ${o.externalId}, ${o.name}, ${o.customerId}, ${o.firstName},
      ${v.email_hash}, ${v.phone_hash}, ${v.phone_last4}, ${o.email}, ${o.phone}, ${o.marketingConsent}, ${o.city}, ${o.province}, ${o.country}, ${o.currency},
      ${o.total}, ${o.gateways.join(', ') || null}, ${isCod}, ${o.financialStatus}, ${o.fulfillmentStatus}, ${orderStatus},
      ${ts(o.cancelledAt)}, ${new Date(o.createdAt)}, ${updatedAt}, ${o.amounts ? tx.json(o.amounts as never) : null})
    on conflict (brand_id, source, external_id) do update set
      order_number = excluded.order_number, shopify_customer_id = excluded.shopify_customer_id,
      customer_first_name = excluded.customer_first_name,
      email_hash = coalesce(excluded.email_hash, track.orders.email_hash), phone_hash = coalesce(excluded.phone_hash, track.orders.phone_hash), phone_last4 = coalesce(excluded.phone_last4, track.orders.phone_last4),
      contact_email = coalesce(excluded.contact_email, track.orders.contact_email), contact_phone = coalesce(excluded.contact_phone, track.orders.contact_phone),
      marketing_consent = coalesce(excluded.marketing_consent, track.orders.marketing_consent),
      ship_city = excluded.ship_city, ship_province = excluded.ship_province, ship_country = excluded.ship_country,
      currency = excluded.currency, total_amount = excluded.total_amount, payment_gateway = excluded.payment_gateway, is_cod = excluded.is_cod,
      financial_status = excluded.financial_status, fulfillment_status = excluded.fulfillment_status, order_status = excluded.order_status,
      cancelled_at = excluded.cancelled_at, shopify_updated_at = excluded.shopify_updated_at,
      amounts = coalesce(excluded.amounts, track.orders.amounts)
    returning id, (xmax = 0) as created`;
  const orderId = row!.id as string;
  const created = Boolean(row!.created);

  for (const it of o.items) {
    await tx`insert into track.order_items (order_id, external_id, product_id, variant_id, title, variant_title, quantity, image_url)
             values (${orderId}, ${it.externalId}, ${it.productId}, ${it.variantId}, ${it.title}, ${it.variantTitle}, ${it.quantity}, ${it.imageUrl})
             on conflict (order_id, external_id) do update set title = excluded.title, variant_title = excluded.variant_title,
               quantity = excluded.quantity, image_url = coalesce(excluded.image_url, track.order_items.image_url)`;
  }

  let shipmentsCreated = 0;
  let eventsApplied = 0;

  // An order without fulfillments gets one "pending" shipment so customers see confirmation and packing progress.
  const [anyShipment] = await tx`select id from track.shipments where order_id = ${orderId} limit 1`;
  if (!anyShipment && o.fulfillments.length === 0 && orderStatus !== 'cancelled') {
    const [s] = await tx`
      insert into track.shipments (brand_id, order_id, provider_code, current_status, current_status_at, ship_city, cod_amount, created_by)
      values (${brandId}, ${orderId}, 'manual', 'order_placed', ${new Date(o.createdAt)}, ${o.city}, ${isCod ? o.total : null}, 'shopify')
      returning id`;
    shipmentsCreated++;
    const r = await recordEvent(tx, { brandId, shipmentId: s!.id, source: 'shopify', providerCode: 'shopify', canonicalStatus: 'confirmed',
      description: 'Order received and confirmed', occurredAt: new Date(o.createdAt) });
    if (r.applied) eventsApplied++;
  }

  // Our own branded link must never be mistaken for the courier's URL (write-back would otherwise loop).
  const [brand] = await tx`select tracking_page_url from core.brands where id = ${brandId}`;
  const branded = (brand?.tracking_page_url as string | null)?.replace(/#.*$/, '') ?? null;
  for (const f of o.fulfillments) {
    f.tracking = f.tracking.map((t) => (branded && t.url?.startsWith(branded) ? { ...t, url: null } : t));
    const res = await upsertFulfillment(tx, brandId, orderId, o, f, isCod);
    shipmentsCreated += res.created;
    eventsApplied += res.applied;
  }

  if (orderStatus === 'cancelled' && o.cancelledAt) {
    const open = await tx`select s.id from track.shipments s join track.shipment_statuses st on st.code = s.current_status
                           where s.order_id = ${orderId} and not st.is_terminal and s.dispatched_at is null`;
    for (const s of open) {
      const r = await recordEvent(tx, { brandId, shipmentId: s.id, source: 'shopify', providerCode: 'shopify', canonicalStatus: 'cancelled',
        description: 'Order cancelled', occurredAt: new Date(o.cancelledAt) });
      if (r.applied) eventsApplied++;
    }
  }

  void created;
  return { orderId, shipmentsCreated, eventsApplied };
}

async function upsertFulfillment(tx: Tx, brandId: string, orderId: string, o: OrderInput, f: FulfillmentInput, isCod: boolean) {
  let created = 0;
  let applied = 0;
  const [ful] = await tx`
    insert into track.fulfillments (brand_id, order_id, external_id, name, shopify_status, shopify_display_status)
    values (${brandId}, ${orderId}, ${f.externalId}, ${f.name}, ${f.status}, ${f.displayStatus})
    on conflict (order_id, external_id) do update set name = excluded.name, shopify_status = excluded.shopify_status,
      shopify_display_status = excluded.shopify_display_status
    returning id`;
  const fulfillmentId = ful!.id as string;
  const when = ts(f.updatedAt) ?? ts(f.createdAt) ?? new Date();
  const refs = f.tracking.length ? f.tracking : [null];

  for (const ref of refs) {
    const courier = await resolveCourier(tx, brandId, ref?.company ?? null);
    let shipmentId: string | null = null;

    if (ref) {
      const [byNumber] = await tx`select id from track.shipments where brand_id = ${brandId}
                                    and tracking_number_normalized = upper(regexp_replace(${ref.number}, '\\s', '', 'g'))`;
      shipmentId = byNumber?.id ?? null;
    }
    if (!shipmentId) {
      // Adopt the order's pending placeholder (no tracking yet) or a tracking-less shipment of this fulfillment.
      const [placeholder] = await tx`
        select id from track.shipments where order_id = ${orderId} and (tracking_number is null or tracking_number = '')
          and (fulfillment_id is null or fulfillment_id = ${fulfillmentId}) and current_status <> 'cancelled'
        order by created_at limit 1`;
      shipmentId = placeholder?.id ?? null;
    }

    if (shipmentId) {
      await tx`update track.shipments set fulfillment_id = ${fulfillmentId},
                 tracking_number = coalesce(${ref?.number ?? null}, tracking_number),
                 courier_tracking_url = coalesce(${ref?.url ?? null}, courier_tracking_url),
                 courier_name = coalesce(${courier.courierName}, courier_name),
                 provider_code = case when tracking_number is null or provider_code in ('manual', 'shopify') then ${courier.providerCode} else provider_code end,
                 courier_connection_id = coalesce(courier_connection_id, ${courier.connectionId}),
                 next_refresh_at = coalesce(next_refresh_at, now() + interval '30 minutes')
               where id = ${shipmentId}`;
    } else {
      const [s] = await tx`
        insert into track.shipments (brand_id, order_id, fulfillment_id, courier_connection_id, provider_code, courier_name, tracking_number,
          courier_tracking_url, current_status, current_status_at, ship_city, cod_amount, created_by, next_refresh_at)
        values (${brandId}, ${orderId}, ${fulfillmentId}, ${courier.connectionId}, ${courier.providerCode}, ${courier.courierName},
          ${ref?.number ?? null}, ${ref?.url ?? null}, 'order_placed', ${new Date(o.createdAt)}, ${o.city},
          ${isCod ? o.total : null}, 'shopify', now() + interval '30 minutes')
        on conflict do nothing
        returning id`;
      if (!s) continue;
      shipmentId = s.id as string;
      created++;
      const r0 = await recordEvent(tx, { brandId, shipmentId, source: 'shopify', providerCode: 'shopify', canonicalStatus: 'confirmed',
        description: 'Order received and confirmed', occurredAt: new Date(o.createdAt) });
      if (r0.applied) applied++;
    }

    if (isCod && ref) {
      // COD is collected once per order: attach the expectation to the first tracked parcel only.
      await tx`insert into track.cod_settlements (brand_id, shipment_id, expected_amount, status)
               select ${brandId}, ${shipmentId}, ${o.total ?? 0}, 'awaiting_delivery'
                where not exists (select 1 from track.cod_settlements c join track.shipments s on s.id = c.shipment_id where s.order_id = ${orderId})
               on conflict (shipment_id) do nothing`;
    }

    if (ref) {
      const r1 = await recordEvent(tx, { brandId, shipmentId, source: 'shopify', providerCode: 'shopify', canonicalStatus: 'ready_for_pickup',
        description: `Packed and handed to ${ref.company ?? 'the courier'} for pickup`, occurredAt: ts(f.createdAt) ?? when });
      if (r1.applied) applied++;
    }
    if (f.displayStatus) {
      const r2 = await recordEvent(tx, { brandId, shipmentId, source: 'shopify', providerCode: 'shopify', providerStatus: f.displayStatus,
        occurredAt: when, estimatedDeliveryAt: ts(f.estimatedDeliveryAt) });
      if (r2.applied) applied++;
    }
    if (f.status === 'CANCELLED') {
      const r3 = await recordEvent(tx, { brandId, shipmentId, source: 'shopify', providerCode: 'shopify', canonicalStatus: 'cancelled',
        description: 'Fulfillment cancelled', occurredAt: when });
      if (r3.applied) applied++;
    }
  }
  return { created, applied };
}

/** fulfillment_events/create webhook: one carrier event written to Shopify by a courier app. */
export async function applyShopifyFulfillmentEvent(tx: Tx, brandId: string, ev: Record<string, unknown>): Promise<'applied' | 'stored' | 'no_shipment' | 'duplicate'> {
  const fulfillmentId = String(ev.fulfillment_id ?? '');
  const ships = await tx`select s.id from track.shipments s join track.fulfillments f on f.id = s.fulfillment_id
                          where f.brand_id = ${brandId} and f.external_id = ${fulfillmentId}`;
  if (ships.length === 0) return 'no_shipment';
  let outcome: 'applied' | 'stored' | 'duplicate' = 'duplicate';
  for (const s of ships) {
    const loc = [ev.city, ev.province].filter(Boolean).join(', ') || null;
    const r = await recordEvent(tx, { brandId, shipmentId: s.id, source: 'shopify', providerCode: 'shopify',
      providerStatus: String(ev.status ?? '').toUpperCase(), description: (ev.message as string) ?? null, location: loc,
      occurredAt: new Date(String(ev.happened_at ?? ev.created_at ?? new Date().toISOString())),
      estimatedDeliveryAt: ev.estimated_delivery_at ? new Date(String(ev.estimated_delivery_at)) : null, raw: ev });
    if (r.applied) outcome = 'applied';
    else if (r.inserted && outcome !== 'applied') outcome = 'stored';
  }
  return outcome;
}

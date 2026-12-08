'use server';
import { zonedLocalToUtc } from '@/lib/utils';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { assertCan, requireBrand } from '@/core/auth';
import { staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { emailHash, phoneHash, phoneLast4 } from '@/core/crypto';
import { recordEvent } from '@/modules/track/events';
import { isStatus, STATUSES } from '@/modules/track/status';
import { ensureOrderToken, ensureShipmentToken, revokeOrderTokens } from '@/modules/track/tokens';
import { importShipmentsCsv, type ImportReport } from '@/modules/track/csv';

const NewShipment = z.object({
  order_number: z.string().trim().max(40).optional().default(''),
  first_name: z.string().trim().max(60).optional().default(''),
  email: z.string().trim().email().optional().or(z.literal('')).default(''),
  phone: z.string().trim().max(30).optional().default(''),
  city: z.string().trim().max(80).optional().default(''),
  provider_code: z.string().trim().min(2).max(30),
  courier_name: z.string().trim().max(60).optional().default(''),
  tracking_number: z.string().trim().max(64).optional().default(''),
  status: z.enum(STATUSES),
  cod_amount: z.string().trim().optional().default(''),
});

/** Manual shipment creation (Phase 1 MVP and couriers without APIs). Writes go through RLS as the staff member. */
export async function createShipment(form: FormData) {
  const staff = await requireBrand();
  assertCan(staff.brand.role, 'operate');
  const d = NewShipment.parse(Object.fromEntries(form));
  const brandId = staff.brand.id;
  const id = await staffAction(staff.userId, brandId, 'operate', async (tx) => {
    let orderId: string | null = null;
    if (d.order_number) {
      const [existing] = await tx`select id from track.orders where brand_id = ${brandId} and order_number_normalized = lower(regexp_replace(${d.order_number}, '[^A-Za-z0-9]', '', 'g')) limit 1`;
      orderId = existing?.id ?? null;
      if (!orderId) {
        const [o] = await tx`insert into track.orders (brand_id, source, external_id, order_number, customer_first_name, email_hash, phone_hash, phone_last4,
                               contact_email, contact_phone, ship_city, is_cod, total_amount)
                             values (${brandId}, 'manual', ${`manual-${Date.now()}`}, ${d.order_number}, ${d.first_name || null},
                               ${d.email ? emailHash(d.email) : null}, ${d.phone ? phoneHash(d.phone) : null}, ${d.phone ? phoneLast4(d.phone) : null},
                               ${d.email || null}, ${d.phone || null}, ${d.city || null}, ${Boolean(d.cod_amount)}, ${d.cod_amount ? Number(d.cod_amount) : null})
                             returning id`;
        orderId = o!.id;
      }
    }
    const [s] = await tx`insert into track.shipments (brand_id, order_id, provider_code, courier_name, tracking_number, ship_city, cod_amount, created_by, current_status_at)
                         values (${brandId}, ${orderId}, ${d.provider_code}, ${d.courier_name || null}, ${d.tracking_number || null}, ${d.city || null},
                                 ${d.cod_amount ? Number(d.cod_amount) : null}, ${`user:${staff.userId}`}, ${new Date(0)})
                         returning id`;
    await recordEvent(tx, { brandId, shipmentId: s!.id, source: 'manual', providerCode: d.provider_code, canonicalStatus: d.status,
      description: 'Created by staff', occurredAt: new Date(), actorUserId: staff.userId });
    if (d.cod_amount) {
      await tx`insert into track.cod_settlements (brand_id, shipment_id, expected_amount, status) values (${brandId}, ${s!.id}, ${Number(d.cod_amount)}, 'awaiting_delivery')
               on conflict (shipment_id) do nothing`;
    }
    await audit(tx, { brandId, actorUserId: staff.userId, action: 'shipment.created', entityType: 'shipment', entityId: s!.id });
    return s!.id as string;
  });
  redirect(`/shipments/${id}`);
}

const AddEvent = z.object({
  shipment_id: z.string().uuid(),
  status: z.enum(STATUSES),
  occurred_at: z.string().min(10),
  description: z.string().trim().max(500).optional().default(''),
  location: z.string().trim().max(160).optional().default(''),
  correction: z.string().optional(),
  reason: z.string().trim().max(300).optional().default(''),
});

export async function addEvent(form: FormData) {
  const staff = await requireBrand();
  assertCan(staff.brand.role, 'operate');
  const d = AddEvent.parse(Object.fromEntries(form));
  const isCorrection = d.correction === 'on';
  if (isCorrection && d.reason.length < 5) throw new Error('A correction needs a reason (it is recorded in the audit log).');
  const when = zonedLocalToUtc(d.occurred_at, staff.brand.timezone, new Date());
  if (Number.isNaN(when.getTime()) || when.getTime() > Date.now() + 5 * 60_000) throw new Error('Event time must be a valid time, not in the future.');
  await staffAction(staff.userId, staff.brand.id, 'operate', async (tx) => {
    const r = await recordEvent(tx, { brandId: staff.brand.id, shipmentId: d.shipment_id, source: 'manual', providerCode: 'manual',
      canonicalStatus: isStatus(d.status) ? d.status : 'unknown', description: d.description || null, location: d.location || null, occurredAt: when,
      isCorrection, correctionReason: isCorrection ? d.reason : null, actorUserId: staff.userId });
    if (!isCorrection) await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'shipment.event_added', entityType: 'shipment', entityId: d.shipment_id, details: { status: d.status } });
    return r;
  });
  revalidatePath(`/shipments/${d.shipment_id}`);
}

export async function updateShipment(form: FormData) {
  const staff = await requireBrand();
  assertCan(staff.brand.role, 'operate');
  const id = z.string().uuid().parse(form.get('shipment_id'));
  const tracking = String(form.get('tracking_number') ?? '').trim().slice(0, 64) || null;
  const courier = String(form.get('courier_name') ?? '').trim().slice(0, 60) || null;
  const conn = String(form.get('courier_connection_id') ?? '') || null;
  await staffAction(staff.userId, staff.brand.id, 'operate', async (tx) => {
    await tx`update track.shipments set tracking_number = ${tracking}, courier_name = ${courier}, courier_connection_id = ${conn},
               provider_code = coalesce((select provider_code from track.courier_connections where id = ${conn}), provider_code)
             where id = ${id} and brand_id = ${staff.brand.id}`;
    await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'shipment.updated', entityType: 'shipment', entityId: id, details: { tracking, courier, conn } });
  });
  revalidatePath(`/shipments/${id}`);
}

/** Tracking link for staff to share. Issuing uses the server role because tokens are not readable by staff roles. */
export async function issueLink(form: FormData) {
  const staff = await requireBrand();
  assertCan(staff.brand.role, 'support');
  const id = z.string().uuid().parse(form.get('shipment_id'));
  const rotate = form.get('rotate') === '1';
  await staffAction(staff.userId, staff.brand.id, 'support', async (tx) => {
    const [s] = await tx`select id, order_id from track.shipments where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!s) throw new Error('Not found');
    if (rotate && s.order_id) await revokeOrderTokens(tx, staff.brand.id, s.order_id);
    if (s.order_id) await ensureOrderToken(tx, staff.brand.id, s.order_id); else await ensureShipmentToken(tx, staff.brand.id, id);
    await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: rotate ? 'tracking_link.rotated' : 'tracking_link.issued', entityType: 'shipment', entityId: id });
  });
  revalidatePath(`/shipments/${id}`);
}

export async function importCsvAction(_prev: ImportReport | null, form: FormData): Promise<ImportReport | null> {
  const staff = await requireBrand();
  assertCan(staff.brand.role, 'operate');
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) return { total: 0, succeeded: 0, failed: 1, rows: [{ row: 0, ok: false, message: 'Choose a CSV file.' }] };
  if (file.size > 2_000_000) return { total: 0, succeeded: 0, failed: 1, rows: [{ row: 0, ok: false, message: 'File is larger than 2 MB.' }] };
  const text = await file.text();
  try {
    return await staffAction(staff.userId, staff.brand.id, 'operate', (tx) => importShipmentsCsv(tx, staff.brand.id, text, staff.userId));
  } catch (e) {
    return { total: 0, succeeded: 0, failed: 1, rows: [{ row: 0, ok: false, message: (e as Error).message }] };
  }
}

'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireBrand } from '@/core/auth';
import { asUser, staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { encrypt, newToken } from '@/core/crypto';
import { STATUSES } from '@/modules/track/status';
import { adapterFor } from '@/modules/track/couriers/registry';

export async function updateException(form: FormData) {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  const status = z.enum(['acknowledged', 'resolved', 'open']).parse(form.get('status'));
  const note = String(form.get('note') ?? '').slice(0, 300) || null;
  await asUser(staff.userId, async (tx) => {
    const r = await tx`update track.shipment_exceptions set status = ${status}, resolution_note = coalesce(${note}, resolution_note),
                         resolved_at = case when ${status} = 'resolved' then now() else null end,
                         resolved_by = case when ${status} = 'resolved' then ${staff.userId}::uuid else null end,
                         assignee_user_id = coalesce(assignee_user_id, ${staff.userId}::uuid)
                       where id = ${id} returning id`;
    if (!r.length) throw new Error('Not allowed');
    await audit(tx, { brandId: staff.brand.id, action: `exception.${status}`, entityType: 'exception', entityId: id });
  });
  revalidatePath('/exceptions');
}

const Conn = z.object({
  provider_code: z.string().min(2).max(30),
  label: z.string().trim().min(2).max(60),
  shopify_company_names: z.string().max(300).optional().default(''),
  transit_sla_days: z.coerce.number().int().min(1).max(60).default(5),
  cod_settlement_days: z.coerce.number().int().min(1).max(90).default(7),
  poll_interval_minutes: z.coerce.number().int().min(15).max(1440).default(180),
});

export async function saveConnection(form: FormData) {
  const staff = await requireBrand();
  const d = Conn.parse(Object.fromEntries(form));
  const id = String(form.get('id') ?? '') || null;
  const names = d.shopify_company_names.split(',').map((s) => s.trim()).filter(Boolean);
  const adapter = adapterFor(d.provider_code);
  const initial = adapter?.integrationStatus === 'awaiting_documentation' ? 'awaiting_documentation' : d.provider_code === 'manual' ? 'verified' : 'awaiting_credentials';
  await asUser(staff.userId, async (tx) => {
    if (id) {
      await tx`update track.courier_connections set label = ${d.label}, shopify_company_names = ${names}, transit_sla_days = ${d.transit_sla_days},
                 cod_settlement_days = ${d.cod_settlement_days}, poll_interval_minutes = ${d.poll_interval_minutes} where id = ${id} and brand_id = ${staff.brand.id}`;
    } else {
      await tx`insert into track.courier_connections (brand_id, provider_code, label, status, shopify_company_names, transit_sla_days, cod_settlement_days, poll_interval_minutes, verified_at)
               values (${staff.brand.id}, ${d.provider_code}, ${d.label}, ${initial}, ${names}, ${d.transit_sla_days}, ${d.cod_settlement_days}, ${d.poll_interval_minutes},
                       ${initial === 'verified' ? new Date() : null})`;
    }
    await audit(tx, { brandId: staff.brand.id, action: id ? 'courier_connection.updated' : 'courier_connection.created', details: { provider: d.provider_code, label: d.label } });
  });
  revalidatePath('/integrations/couriers');
}

/** Generates a new signing secret for the generic webhook. Shown once, stored encrypted. */
export async function rotateWebhookSecret(_prev: { secret?: string; error?: string } | null, form: FormData): Promise<{ secret?: string; error?: string }> {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  const secret = newToken();
  try {
    await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
      const [c] = await tx`select id, provider_code from track.courier_connections where id = ${id} and brand_id = ${staff.brand.id}`;
      if (!c || c.provider_code !== 'generic') throw new Error('Only generic webhook connections use a signing secret.');
      await tx`insert into core.integration_secrets (brand_id, owner_kind, owner_id, name, ciphertext) values (${staff.brand.id}, 'connection', ${id}, 'webhook_secret', ${encrypt(secret)})
               on conflict (owner_kind, owner_id, name) do update set ciphertext = excluded.ciphertext, rotated_at = now()`;
      await tx`update track.courier_connections set status = 'pending_verification', verified_at = null where id = ${id}`;
      await audit(tx, { brandId: staff.brand.id, action: 'courier_connection.secret_rotated', entityType: 'courier_connection', entityId: id });
    });
  } catch (e) { return { error: (e as Error).message }; }
  revalidatePath('/integrations/couriers');
  return { secret };
}

export async function setConnectionEnabled(form: FormData) {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  const enable = form.get('enable') === '1';
  await asUser(staff.userId, async (tx) => {
    await tx`update track.courier_connections set status = case when ${enable} then case when verified_at is not null then 'verified' else 'pending_verification' end else 'disabled' end
             where id = ${id} and brand_id = ${staff.brand.id}`;
    await audit(tx, { brandId: staff.brand.id, action: enable ? 'courier_connection.enabled' : 'courier_connection.disabled', entityType: 'courier_connection', entityId: id });
  });
  revalidatePath('/integrations/couriers');
}

export async function addMapping(form: FormData) {
  const staff = await requireBrand();
  const provider = z.string().min(2).max(30).parse(form.get('provider_code'));
  const providerStatus = z.string().trim().min(1).max(80).parse(form.get('provider_status'));
  const canonical = z.enum(STATUSES).parse(form.get('canonical_status'));
  await asUser(staff.userId, async (tx) => {
    await tx`insert into track.courier_status_mappings (brand_id, provider_code, provider_status, canonical_status)
             values (${staff.brand.id}, ${provider}, ${providerStatus}, ${canonical})
             on conflict (coalesce(brand_id, '00000000-0000-0000-0000-000000000000'::uuid), provider_code, lower(provider_status))
             do update set canonical_status = excluded.canonical_status`;
    await tx`update track.shipment_exceptions set status = 'resolved', resolved_at = now(), resolution_note = 'Status mapping added'
             where brand_id = ${staff.brand.id} and kind = 'unmapped_status' and status <> 'resolved' and dedupe_key = ${`unmapped:${providerStatus.toLowerCase()}`}`;
    await audit(tx, { brandId: staff.brand.id, action: 'status_mapping.saved', details: { provider, providerStatus, canonical } });
  });
  revalidatePath('/integrations/couriers');
}

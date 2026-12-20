'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireBrand } from '@/core/auth';
import { asUser, staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { enqueue } from '@/core/jobs';
import { DEFAULT_TEMPLATES } from '@/modules/track/notifications/render';
import { sendNotification } from '@/modules/track/notifications/dispatch';
import { RULES } from '@/modules/track/automations/engine';

export async function seedTemplates() {
  const staff = await requireBrand();
  await asUser(staff.userId, async (tx) => {
    for (const t of DEFAULT_TEMPLATES) for (const channel of ['email', 'whatsapp', 'staff']) {
      await tx`insert into track.notification_templates (brand_id, event, channel, enabled, urgent, subject, body, whatsapp_params)
               values (${staff.brand.id}, ${t.event}, ${channel}, false, ${t.urgent ?? false}, ${t.subject}, ${t.body},
                       ${channel === 'whatsapp' ? ['first_name', 'order_number', 'tracking_url'] : []})
               on conflict (brand_id, event, channel) do nothing`;
    }
    await audit(tx, { brandId: staff.brand.id, action: 'templates.seeded' });
  });
  revalidatePath('/notifications/templates');
}

const Tpl = z.object({
  id: z.string().uuid(), subject: z.string().max(200).optional().default(''), body: z.string().min(1).max(2000),
  whatsapp_template_name: z.string().max(100).regex(/^[a-z0-9_]*$/, 'lowercase, digits and _ only').optional().default(''),
  whatsapp_language: z.string().max(10).optional().default('en'), whatsapp_params: z.string().max(300).optional().default(''),
});
export async function saveTemplate(form: FormData) {
  const staff = await requireBrand();
  const d = Tpl.parse(Object.fromEntries(form));
  await asUser(staff.userId, async (tx) => {
    await tx`update track.notification_templates set subject = ${d.subject || null}, body = ${d.body}, enabled = ${form.get('enabled') === 'on'},
               urgent = ${form.get('urgent') === 'on'}, whatsapp_template_name = ${d.whatsapp_template_name || null}, whatsapp_language = ${d.whatsapp_language || 'en'},
               whatsapp_params = ${d.whatsapp_params.split(',').map((s) => s.trim()).filter(Boolean)}, updated_at = now()
             where id = ${d.id} and brand_id = ${staff.brand.id}`;
    await audit(tx, { brandId: staff.brand.id, action: 'template.saved', entityType: 'notification_template', entityId: d.id });
  });
  revalidatePath('/notifications/templates');
}

/** Test send to an address/number typed by staff, using a real shipment's data. Works even while messaging is off. */
export async function testSend(form: FormData) {
  const staff = await requireBrand();
  const templateId = z.string().uuid().parse(form.get('id'));
  const to = z.string().trim().min(5).max(120).parse(form.get('to'));
  let msg: string;
  try {
    const res = await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
      const [t] = await tx`select event, channel from track.notification_templates where id = ${templateId} and brand_id = ${staff.brand.id}`;
      const [s] = await tx`select id, order_id from track.shipments where brand_id = ${staff.brand.id} and order_id is not null order by created_at desc limit 1`;
      if (!t || !s) throw new Error('Needs at least one shipment with an order to fill the placeholders.');
      const [j] = await tx`insert into track.notification_jobs (brand_id, shipment_id, order_id, event, channel, idempotency_key, is_test)
                           values (${staff.brand.id}, ${s.id}, ${s.order_id}, ${t.event}, ${t.channel}, ${`test:${templateId}:${Date.now()}`}, true) returning id`;
      await audit(tx, { brandId: staff.brand.id, action: 'template.test_sent', entityType: 'notification_template', entityId: templateId });
      return sendNotification(tx, j!.id, { testRecipient: to });
    });
    msg = res.ok ? 'ok=Test message accepted by the provider. Check the inbox/phone.' : `err=${encodeURIComponent(res.error ?? 'failed')}`;
  } catch (e) { msg = `err=${encodeURIComponent((e as Error).message)}`; }
  redirect(`/notifications/templates?${msg}`);
}

export async function retryNotification(form: FormData) {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  await staffAction(staff.userId, staff.brand.id, 'support', async (tx) => {
    const [j] = await tx`update track.notification_jobs set status = 'queued' where id = ${id} and brand_id = ${staff.brand.id} and status in ('failed', 'dead') returning id`;
    if (j) await enqueue(tx, 'notification.send', { notificationJobId: id }, { brandId: staff.brand.id, idempotencyKey: `notify:${id}:retry:${Date.now()}` });
    await audit(tx, { brandId: staff.brand.id, action: 'notification.retried', entityType: 'notification_job', entityId: id });
  });
  revalidatePath('/notifications');
}

export async function markAllRead() {
  const staff = await requireBrand();
  await asUser(staff.userId, (tx) => tx`update track.staff_notifications set read_at = now() where brand_id = ${staff.brand.id} and read_at is null`);
  revalidatePath('/notifications');
}

export async function saveRule(form: FormData) {
  const staff = await requireBrand();
  const key = z.enum(RULES.map((r) => r.key) as [string, ...string[]]).parse(form.get('rule_key'));
  const def = RULES.find((r) => r.key === key)!.defaults;
  const config: Record<string, number> = {};
  for (const k of Object.keys(def)) { const v = Number(form.get(k)); if (Number.isFinite(v) && v >= 0 && v <= 1000) config[k] = v; }
  await asUser(staff.userId, async (tx) => {
    await tx`insert into track.automation_rules (brand_id, rule_key, enabled, config) values (${staff.brand.id}, ${key}, ${form.get('enabled') === 'on'}, ${tx.json(config as never)})
             on conflict (brand_id, rule_key) do update set enabled = excluded.enabled, config = excluded.config, updated_at = now()`;
    await audit(tx, { brandId: staff.brand.id, action: 'automation.rule_saved', details: { key, enabled: form.get('enabled') === 'on', config } });
  });
  revalidatePath('/automations');
}

export async function setEmergencyStop(form: FormData) {
  const staff = await requireBrand();
  const paused = form.get('paused') === '1';
  await asUser(staff.userId, async (tx) => {
    await tx`update core.brands set automations_paused = ${paused} where id = ${staff.brand.id}`;
    await audit(tx, { brandId: staff.brand.id, action: paused ? 'automation.emergency_stop' : 'automation.resumed' });
  });
  revalidatePath('/automations');
}

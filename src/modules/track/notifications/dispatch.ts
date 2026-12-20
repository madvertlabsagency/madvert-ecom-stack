import type { Tx } from '@/core/db';
import { enqueue } from '@/core/jobs';
import { maskEmail, maskPhone } from '@/core/crypto';
import { ensureOrderToken, ensureShipmentToken, trackingUrl } from '../tokens';
import { label, type Status } from '../status';
import { etaText, renderEmailHtml, renderText, respectQuietHours, SHOPIFY_NATIVE_EMAIL_EVENTS, STATUS_TO_EVENT, type Vars } from './render';
import { sendEmailResend, sendWhatsAppTemplate, toWhatsAppNumber, type SendResult } from './channels';

/**
 * Called by the shipment.status_changed job. Creates at most one notification job per
 * (shipment or order, event, channel) through a unique idempotency key, so retries, duplicate webhooks and
 * out-of-order events never message a customer twice.
 */
export async function planNotifications(tx: Tx, brandId: string, shipmentId: string, status: Status): Promise<string[]> {
  const event = STATUS_TO_EVENT[status];
  if (!event) return [];
  const [ctx] = await tx`
    select b.messaging_enabled, b.automations_paused, b.timezone, s.order_id, s.is_demo,
           ns.quiet_hours_start::text as qs, ns.quiet_hours_end::text as qe, coalesce(ns.skip_when_shopify_notifies, true) as skip_shopify,
           (select enabled from track.automation_rules where brand_id = b.id and rule_key = 'notify_out_for_delivery') as ofd_rule
      from track.shipments s join core.brands b on b.id = s.brand_id
      left join track.notification_settings ns on ns.brand_id = b.id
     where s.id = ${shipmentId} and s.brand_id = ${brandId}`;
  if (!ctx || ctx.automations_paused || ctx.is_demo) return [];
  if (event === 'out_for_delivery' && ctx.ofd_rule === false) return [];

  const templates = await tx`select channel, urgent from track.notification_templates
                              where brand_id = ${brandId} and event = ${event} and enabled = true`;
  const created: string[] = [];
  for (const t of templates) {
    const scope = event === 'order_confirmed' && ctx.order_id ? `order:${ctx.order_id}` : `shipment:${shipmentId}`;
    const key = `${scope}:${event}:${t.channel}`;
    let skip: string | null = null;
    if (t.channel !== 'staff' && !ctx.messaging_enabled) skip = 'External messaging is turned off for this brand';
    else if (t.channel === 'email' && ctx.skip_shopify && SHOPIFY_NATIVE_EMAIL_EVENTS.has(event)) skip = 'Shopify sends this email natively';
    const when = t.urgent ? new Date() : respectQuietHours(new Date(), ctx.timezone, ctx.qs, ctx.qe);
    const [job] = await tx`
      insert into track.notification_jobs (brand_id, shipment_id, order_id, event, channel, idempotency_key, status, skip_reason, scheduled_for)
      values (${brandId}, ${shipmentId}, ${ctx.order_id}, ${event}, ${t.channel}, ${key}, ${skip ? 'skipped' : when > new Date() ? 'scheduled' : 'queued'}, ${skip}, ${when})
      on conflict (idempotency_key) do nothing returning id`;
    if (!job) continue;
    if (skip) {
      await tx`insert into track.notification_logs (brand_id, job_id, channel, outcome, error) values (${brandId}, ${job.id}, ${t.channel}, 'skipped', ${skip})`;
      continue;
    }
    await enqueue(tx, 'notification.send', { notificationJobId: job.id }, { brandId, idempotencyKey: `notify:${job.id}`, runAt: when, maxAttempts: 5 });
    created.push(job.id);
  }
  return created;
}

export async function buildVars(tx: Tx, brandId: string, shipmentId: string): Promise<{ vars: Vars; email: string | null; phone: string | null; brand: { name: string } }> {
  const [r] = await tx`
    select b.name as brand_name, b.timezone, b.support_phone, b.support_email, b.tracking_page_url,
           s.id, s.order_id, s.current_status, s.tracking_number, coalesce(cc.label, s.courier_name) as courier,
           s.estimated_delivery_at, s.estimated_delivery_source,
           o.order_number, o.customer_first_name, o.contact_email, o.contact_phone
      from track.shipments s join core.brands b on b.id = s.brand_id
      left join track.orders o on o.id = s.order_id
      left join track.courier_connections cc on cc.id = s.courier_connection_id
     where s.id = ${shipmentId} and s.brand_id = ${brandId}`;
  if (!r) throw new Error('Shipment not found');
  const token = r.order_id ? await ensureOrderToken(tx, brandId, r.order_id) : await ensureShipmentToken(tx, brandId, shipmentId);
  const url = r.tracking_page_url ? trackingUrl(r.tracking_page_url, token) : null;
  return {
    email: r.contact_email, phone: r.contact_phone, brand: { name: r.brand_name },
    vars: {
      first_name: r.customer_first_name ?? 'there', order_number: r.order_number ?? '', tracking_url: url,
      status: label(r.current_status), courier: r.courier ?? 'the courier', tracking_number: r.tracking_number ?? '',
      estimated_delivery: etaText(r.estimated_delivery_at, r.estimated_delivery_source, r.timezone),
      brand_name: r.brand_name, support_phone: r.support_phone ?? '', support_email: r.support_email ?? '',
    },
  };
}

/** notification.send job. Throws on retryable failures so the job queue retries with backoff. */
export async function sendNotification(tx: Tx, notificationJobId: string, opts: { testRecipient?: string } = {}): Promise<SendResult> {
  const [j] = await tx`select nj.*, b.messaging_enabled from track.notification_jobs nj join core.brands b on b.id = nj.brand_id
                        where nj.id = ${notificationJobId} for update of nj`;
  if (!j || j.status === 'sent' || j.status === 'skipped') return { ok: true };
  if (!j.messaging_enabled && j.channel !== 'staff' && !j.is_test) {
    await finish(tx, j as never, 'skipped', null, { ok: false, error: 'External messaging is turned off for this brand' }, null);
    return { ok: false, error: 'messaging disabled' };
  }
  const [t] = await tx`select * from track.notification_templates where brand_id = ${j.brand_id} and event = ${j.event} and channel = ${j.channel}`;
  if (!t) { await finish(tx, j as never, 'skipped', null, { ok: false, error: 'Template removed' }, null); return { ok: false, error: 'no template' }; }
  const { vars, email, phone, brand } = await buildVars(tx, j.brand_id, j.shipment_id);
  const [ns] = await tx`select email_from, email_reply_to from track.notification_settings where brand_id = ${j.brand_id}`;

  let res: SendResult;
  let recipient: string | null = null;
  if (j.channel === 'email') {
    recipient = opts.testRecipient ?? email;
    if (!recipient) res = { ok: false, error: 'Order has no email address', retryable: false };
    else if (!ns?.email_from) res = { ok: false, error: 'Sender address is not set in Notification settings', retryable: false };
    else {
      const text = renderText(t.body, vars);
      res = await sendEmailResend({ from: ns.email_from, to: recipient, replyTo: ns.email_reply_to, subject: renderText(t.subject ?? '', vars),
        text, html: renderEmailHtml(text, brand), idempotencyKey: j.idempotency_key });
    }
  } else if (j.channel === 'whatsapp') {
    recipient = toWhatsAppNumber(opts.testRecipient ?? phone);
    if (!recipient) res = { ok: false, error: 'Order has no valid phone number', retryable: false };
    else if (!t.whatsapp_template_name) res = { ok: false, error: 'No approved WhatsApp template name set', retryable: false };
    else res = await sendWhatsAppTemplate({ to: recipient, template: t.whatsapp_template_name, language: t.whatsapp_language ?? 'en',
      params: (t.whatsapp_params as string[]).map((p) => (vars as Record<string, string | null>)[p] ?? '') });
  } else {
    await tx`insert into track.staff_notifications (brand_id, kind, title, body, link, dedupe_key)
             values (${j.brand_id}, ${j.event}, ${renderText(t.subject ?? t.event, vars)}, ${renderText(t.body, vars)},
                     ${`/shipments/${j.shipment_id}`}, ${j.idempotency_key}) on conflict (dedupe_key) do nothing`;
    res = { ok: true };
  }

  const masked = j.channel === 'email' ? maskEmail(recipient) : maskPhone(recipient);
  if (res.ok) await finish(tx, j as never, 'sent', masked, res, res.providerMessageId ?? null);
  else if (res.retryable) {
    await tx`insert into track.notification_logs (brand_id, job_id, channel, recipient_masked, outcome, error)
             values (${j.brand_id}, ${j.id}, ${j.channel}, ${masked}, 'failed', ${res.error ?? null})`;
    await tx`update track.notification_jobs set attempts = attempts + 1, status = 'failed' where id = ${j.id}`;
    throw new Error(res.error ?? 'send failed');
  } else await finish(tx, j as never, 'failed', masked, res, null);
  return res;
}

async function finish(tx: Tx, j: { id: string; brand_id: string; channel: string }, status: string, masked: string | null, res: SendResult, msgId: string | null) {
  await tx`update track.notification_jobs set status = ${status}, attempts = attempts + 1, skip_reason = ${status === 'skipped' ? res.error ?? null : null} where id = ${j.id}`;
  await tx`insert into track.notification_logs (brand_id, job_id, channel, recipient_masked, provider_message_id, outcome, error)
           values (${j.brand_id}, ${j.id}, ${j.channel}, ${masked}, ${msgId}, ${status === 'sent' ? 'sent' : status === 'skipped' ? 'skipped' : 'failed'}, ${res.error ?? null})`;
}

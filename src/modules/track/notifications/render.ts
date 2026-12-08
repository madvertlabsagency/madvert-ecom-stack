export const PLACEHOLDERS = ['first_name', 'order_number', 'tracking_url', 'status', 'courier', 'tracking_number',
  'estimated_delivery', 'brand_name', 'support_phone', 'support_email'] as const;
export type Vars = Partial<Record<(typeof PLACEHOLDERS)[number], string | null>>;

/** Replace {{placeholder}} tokens. Unknown placeholders are left visible so template mistakes are caught in preview. */
export function renderText(template: string, vars: Vars): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k: string) => {
    const v = (vars as Record<string, string | null | undefined>)[k];
    return v === undefined ? m : v ?? '';
  });
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Plain-text template -> safe HTML email (escaped; URLs become links; no template HTML allowed). */
export function renderEmailHtml(bodyText: string, brand: { name: string; color?: string | null }): string {
  const html = escapeHtml(bodyText)
    .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1" style="color:' + (brand.color ?? '#7a5b2e') + '">$1</a>')
    .split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px">${p.replace(/\n/g, '<br>')}</p>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif;color:#1d1a16">
<div style="max-width:560px;margin:0 auto;padding:32px 24px"><p style="font-size:18px;font-weight:bold;margin:0 0 24px">${escapeHtml(brand.name)}</p>
${html}</div></body></html>`;
}

/** ETA wording rule: only show a date the courier or Shopify supplied; never a guess. */
export function etaText(eta: Date | string | null, source: string | null, timezone: string): string {
  if (!eta || !source) return 'awaiting courier confirmation';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: timezone }).format(new Date(eta));
}

export const DEFAULT_TEMPLATES: { event: string; subject: string; body: string; urgent?: boolean }[] = [
  { event: 'order_confirmed', subject: 'Your {{brand_name}} order {{order_number}} is confirmed', body: 'Hi {{first_name}},\n\nThank you for your order {{order_number}}. We are preparing it now.\n\nTrack it any time: {{tracking_url}}' },
  { event: 'order_packed', subject: 'Order {{order_number}} is packed', body: 'Hi {{first_name}},\n\nYour order {{order_number}} is packed and waiting for the courier.\n\nTrack it: {{tracking_url}}' },
  { event: 'picked_up', subject: 'Order {{order_number}} is on its way', body: 'Hi {{first_name}},\n\n{{courier}} has collected your order {{order_number}}. Tracking number: {{tracking_number}}.\n\nTrack it: {{tracking_url}}' },
  { event: 'in_transit', subject: 'Order {{order_number}} is in transit', body: 'Hi {{first_name}},\n\nYour order {{order_number}} is in transit. Estimated delivery: {{estimated_delivery}}.\n\nTrack it: {{tracking_url}}' },
  { event: 'out_for_delivery', subject: 'Order {{order_number}} is out for delivery', body: 'Hi {{first_name}},\n\nYour order {{order_number}} is out for delivery today. Please keep your phone nearby.\n\nTrack it: {{tracking_url}}', urgent: true },
  { event: 'delivery_attempted', subject: 'We missed you: order {{order_number}}', body: 'Hi {{first_name}},\n\nThe courier tried to deliver order {{order_number}} but could not reach you. Reply here or contact {{support_phone}} to arrange delivery.\n\nTrack it: {{tracking_url}}', urgent: true },
  { event: 'delivery_delayed', subject: 'Order {{order_number}} is delayed', body: 'Hi {{first_name}},\n\nYour order {{order_number}} is running late. We are following up with {{courier}}.\n\nTrack it: {{tracking_url}}' },
  { event: 'address_issue', subject: 'Please confirm your address for order {{order_number}}', body: 'Hi {{first_name}},\n\nThe courier needs help finding your address for order {{order_number}}. Please contact {{support_phone}}.\n\nTrack it: {{tracking_url}}', urgent: true },
  { event: 'delivered', subject: 'Order {{order_number}} was delivered', body: 'Hi {{first_name}},\n\nYour order {{order_number}} has been delivered. Thank you for choosing {{brand_name}}.\n\nDetails: {{tracking_url}}' },
  { event: 'returned_to_origin', subject: 'Order {{order_number}} was returned to us', body: 'Hi {{first_name}},\n\nYour order {{order_number}} could not be delivered and has come back to us. Contact {{support_phone}} and we will help.\n\nDetails: {{tracking_url}}' },
];

export const STATUS_TO_EVENT: Record<string, string> = {
  confirmed: 'order_confirmed', packed: 'order_packed', picked_up: 'picked_up', in_transit: 'in_transit',
  out_for_delivery: 'out_for_delivery', delivery_attempted: 'delivery_attempted', customer_unavailable: 'delivery_attempted',
  delivery_delayed: 'delivery_delayed', address_issue: 'address_issue', delivered: 'delivered', returned_to_origin: 'returned_to_origin',
};

/** Shopify sends its own shipping emails for these; skip our email to avoid duplicates when the brand says so. */
export const SHOPIFY_NATIVE_EMAIL_EVENTS = new Set(['order_confirmed', 'picked_up', 'out_for_delivery', 'delivered']);

/** Next allowed send time given quiet hours in the brand's timezone. */
export function respectQuietHours(now: Date, tz: string, start: string | null, end: string | null): Date {
  if (!start || !end) return now;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const hh = Number(parts.find((p) => p.type === 'hour')!.value), mm = Number(parts.find((p) => p.type === 'minute')!.value);
  const cur = hh * 60 + mm;
  const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h! * 60 + (m ?? 0); };
  const s = toMin(start), e = toMin(end);
  const inQuiet = s > e ? cur >= s || cur < e : cur >= s && cur < e;
  if (!inQuiet) return now;
  const wait = (e - cur + 1440) % 1440;
  return new Date(now.getTime() + wait * 60_000);
}

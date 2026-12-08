/** Channel adapters. Both are replaceable: implement the same `send` shape for another provider. */
export interface SendResult { ok: boolean; providerMessageId?: string; error?: string; retryable?: boolean }

export async function sendEmailResend(args: { from: string; to: string; replyTo?: string | null; subject: string; html: string; text: string; idempotencyKey: string }): Promise<SendResult> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: 'RESEND_API_KEY is not configured', retryable: false };
  const res = await fetch(`${process.env.RESEND_API_BASE ?? 'https://api.resend.com'}/emails`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': args.idempotencyKey.slice(0, 256) },
    body: JSON.stringify({ from: args.from, to: [args.to], subject: args.subject, html: args.html, text: args.text, ...(args.replyTo ? { reply_to: args.replyTo } : {}) }),
  });
  if (res.ok) return { ok: true, providerMessageId: ((await res.json()) as { id?: string }).id };
  return { ok: false, error: `Resend ${res.status}: ${(await res.text()).slice(0, 200)}`, retryable: res.status === 429 || res.status >= 500 };
}

/** WhatsApp Business Cloud API: approved template message with ordered body parameters. */
export async function sendWhatsAppTemplate(args: { to: string; template: string; language: string; params: string[] }): Promise<SendResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN, phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) return { ok: false, error: 'WhatsApp credentials are not configured', retryable: false };
  const version = process.env.WHATSAPP_GRAPH_VERSION ?? 'v27.0';
  const res = await fetch(`${process.env.WHATSAPP_API_BASE ?? 'https://graph.facebook.com'}/${version}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: args.to, type: 'template',
      template: { name: args.template, language: { code: args.language }, components: args.params.length
        ? [{ type: 'body', parameters: args.params.map((text) => ({ type: 'text', text })) }] : [] },
    }),
  });
  if (res.ok) return { ok: true, providerMessageId: ((await res.json()) as { messages?: { id: string }[] }).messages?.[0]?.id };
  return { ok: false, error: `WhatsApp ${res.status}: ${(await res.text()).slice(0, 200)}`, retryable: res.status === 429 || res.status >= 500 };
}

/** Pakistani numbers to E.164 without "+", as the Cloud API expects. Returns null when not plausible. */
export function toWhatsAppNumber(phone: string | null | undefined, defaultCountry = '92'): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = defaultCountry + d.slice(1);
  return d.length >= 10 && d.length <= 15 ? d : null;
}

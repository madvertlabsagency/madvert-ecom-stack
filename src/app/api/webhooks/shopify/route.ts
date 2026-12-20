import { after, NextResponse } from 'next/server';
import { asSystem } from '@/core/db';
import { enqueue } from '@/core/jobs';
import { verifyWebhook } from '@/modules/track/shopify/hmac';
import { runJobs } from '@/modules/track/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Shopify webhooks (subscriptions declared in shopify.app.toml). Order of operations:
 * verify HMAC on the raw body -> persist (deduplicated by X-Shopify-Webhook-Id) -> enqueue durable job -> 200.
 * Processing happens after the response; if this instance dies, the cron worker picks the job up.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = process.env.SHOPIFY_CLIENT_SECRET ?? '';
  if (!verifyWebhook(raw, req.headers.get('x-shopify-hmac-sha256'), secret)) {
    return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
  }
  const topic = req.headers.get('x-shopify-topic') ?? 'unknown';
  const shop = (req.headers.get('x-shopify-shop-domain') ?? '').toLowerCase();
  const webhookId = req.headers.get('x-shopify-webhook-id') ?? req.headers.get('x-shopify-event-id');
  if (!webhookId) return NextResponse.json({ error: 'missing webhook id' }, { status: 400 });
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  // Mandatory privacy webhooks: we hold no customer data beyond orders, which the retention job clears.
  if (topic.startsWith('customers/') || topic === 'shop/redact') {
    await asSystem((tx) => tx`insert into core.audit_logs (actor_kind, action, details) values ('webhook', ${`privacy.${topic}`}, ${tx.json({ shop } as never)})`);
    return NextResponse.json({ ok: true });
  }

  const stored = await asSystem(async (tx) => {
    const [store] = await tx`select brand_id from core.stores where shop_domain = ${shop}`;
    const [row] = await tx`insert into core.webhook_events (source, brand_id, topic, external_id, shop_domain, payload, signature_valid)
                            values ('shopify', ${store?.brand_id ?? null}, ${topic}, ${webhookId}, ${shop}, ${tx.json(payload as never)}, true)
                            on conflict (source, external_id) do nothing returning id`;
    if (row) await enqueue(tx, 'webhook.process', { webhookEventId: row.id }, { brandId: store?.brand_id ?? null, idempotencyKey: `webhook:${row.id}`, priority: 10 });
    return Boolean(row);
  });
  if (stored) after(() => runJobs(`webhook-${webhookId.slice(0, 8)}`, 20_000, 5).catch(() => undefined));
  return NextResponse.json({ ok: true, duplicate: !stored });
}

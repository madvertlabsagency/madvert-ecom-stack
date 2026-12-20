import { after, NextResponse } from 'next/server';
import { asSystem } from '@/core/db';
import { decrypt, sha256 } from '@/core/crypto';
import { enqueue } from '@/core/jobs';
import { verifyGenericSignature } from '@/modules/track/couriers/generic';
import { runJobs } from '@/modules/track/jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Courier / aggregator push endpoint. Only providers with a documented, implemented signature scheme are accepted. */
export async function POST(req: Request, ctx: { params: Promise<{ provider: string; connectionId: string }> }) {
  const { provider, connectionId } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(connectionId)) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const raw = await req.text();
  if (raw.length > 1_000_000) return NextResponse.json({ error: 'too large' }, { status: 413 });

  const result = await asSystem(async (tx) => {
    const [cc] = await tx`select cc.id, cc.brand_id, cc.provider_code, s.ciphertext from track.courier_connections cc
                           left join core.integration_secrets s on s.owner_kind = 'connection' and s.owner_id = cc.id and s.name = 'webhook_secret'
                           where cc.id = ${connectionId} and cc.provider_code = ${provider} and cc.status <> 'disabled'`;
    if (!cc || !cc.ciphertext) return { status: 404 as const };
    if (provider !== 'generic') return { status: 404 as const }; // provider-specific schemes are added with their official docs
    if (!verifyGenericSignature(raw, req.headers.get('x-madvert-signature'), decrypt(cc.ciphertext))) return { status: 401 as const };
    const deliveryId = req.headers.get('x-madvert-delivery-id') ?? sha256(raw);
    const [row] = await tx`insert into core.webhook_events (source, brand_id, topic, external_id, payload, signature_valid)
      values (${`courier:${provider}`}, ${cc.brand_id}, 'tracking.events', ${`${connectionId}:${deliveryId}`},
              ${tx.json({ connectionId, rawBody: raw, headers: { 'x-madvert-signature': req.headers.get('x-madvert-signature') ?? '' } } as never)}, true)
      on conflict (source, external_id) do nothing returning id`;
    if (row) await enqueue(tx, 'webhook.process', { webhookEventId: row.id }, { brandId: cc.brand_id, idempotencyKey: `webhook:${row.id}`, priority: 10 });
    return { status: 200 as const, duplicate: !row };
  });
  if (result.status !== 200) return NextResponse.json({ error: result.status === 401 ? 'invalid signature' : 'not found' }, { status: result.status });
  if (!result.duplicate) after(() => runJobs('courier-webhook', 20_000, 5).catch(() => undefined));
  return NextResponse.json({ ok: true, duplicate: result.duplicate });
}

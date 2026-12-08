import { z } from 'zod';
import { hmacSha256, safeEqual } from '@/core/crypto';
import { isStatus } from '../status';
import type { CourierAdapter } from './types';

/**
 * Generic aggregator / middleware adapter. Any courier aggregator, middleware (Make, n8n, Zapier) or a
 * future courier integration can POST events in this documented format (docs/COURIER_INTEGRATION.md):
 *
 *   POST /api/webhooks/courier/generic/{connectionId}
 *   X-Madvert-Signature: sha256=<hex HMAC-SHA256 of the raw body using the connection's webhook secret>
 *   X-Madvert-Delivery-Id: <unique id per delivery, used for de-duplication>
 *   { "events": [ { "tracking_number": "...", "status": "<provider code>", "canonical_status": "<optional>",
 *                   "description": "...", "location": "...", "occurred_at": "ISO-8601", "estimated_delivery_at": "ISO-8601?" } ] }
 *
 * Provider codes are mapped through courier_status_mappings (provider 'generic' or the brand's own rows).
 * canonical_status, when sent, must be one of the canonical codes; anything else is rejected, not guessed.
 */
export const GenericPayload = z.object({
  events: z.array(z.object({
    tracking_number: z.string().trim().min(3).max(64),
    status: z.string().trim().min(1).max(80),
    canonical_status: z.string().refine(isStatus, 'unknown canonical status').optional(),
    description: z.string().max(500).optional().nullable(),
    location: z.string().max(160).optional().nullable(),
    occurred_at: z.string().datetime({ offset: true }),
    estimated_delivery_at: z.string().datetime({ offset: true }).optional().nullable(),
  })).min(1).max(500),
});

export function verifyGenericSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  return safeEqual(hmacSha256(secret, rawBody, 'hex'), header.slice(7));
}

export const genericAdapter: CourierAdapter = {
  code: 'generic',
  name: 'Generic aggregator (signed webhook)',
  integrationStatus: 'available',
  capabilities: ['webhook_events', 'status_mapping', 'estimated_delivery'],
  async verifyConnection(ctx) {
    const secret = await ctx.secret('webhook_secret');
    return secret ? { ok: true, message: 'Webhook secret is set. Send a signed test event to finish verification.' }
                  : { ok: false, message: 'Generate a webhook secret first.' };
  },
  async parseWebhook(ctx, rawBody, headers) {
    const secret = await ctx.secret('webhook_secret');
    if (!secret || !verifyGenericSignature(rawBody, headers.get('x-madvert-signature'), secret)) throw new Error('invalid_signature');
    const body = GenericPayload.parse(JSON.parse(rawBody));
    return {
      events: body.events.map((e) => ({
        trackingNumber: e.tracking_number, providerStatus: e.status,
        canonicalStatus: e.canonical_status && isStatus(e.canonical_status) ? e.canonical_status : null,
        description: e.description ?? null, location: e.location ?? null, occurredAt: new Date(e.occurred_at),
        estimatedDeliveryAt: e.estimated_delivery_at ? new Date(e.estimated_delivery_at) : null, raw: e,
      })),
    };
  },
};

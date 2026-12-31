import { genericAdapter } from './generic';
import { instaworldAdapter } from './instaworld';
import type { CourierAdapter } from './types';

const manual: CourierAdapter = {
  code: 'manual', name: 'Manual tracking', integrationStatus: 'available',
  capabilities: ['manual_events', 'csv_import'],
  async verifyConnection() { return { ok: true, message: 'Manual tracking needs no credentials.' }; },
};

/** Events that courier apps write onto Shopify fulfillments; received via fulfillment_events webhooks and polled. */
const shopifyEvents: CourierAdapter = {
  code: 'shopify', name: 'Shopify fulfillment events', integrationStatus: 'available',
  capabilities: ['webhook_events', 'polling', 'status_mapping', 'estimated_delivery'],
};

/**
 * Couriers whose official API documentation has not arrived. Their official API documentation has been requested; until then the
 * adapters expose no capabilities and cannot be verified. Do not add URLs or fields from unofficial sources.
 */
function awaitingDocs(code: string, name: string): CourierAdapter {
  return { code, name, integrationStatus: 'awaiting_documentation', capabilities: [] };
}

export const ADAPTERS: Record<string, CourierAdapter> = {
  manual,
  generic: genericAdapter,
  shopify: shopifyEvents,
  leopards: awaitingDocs('leopards', 'Leopards Courier'),
  postex: awaitingDocs('postex', 'PostEx'),
  trax: awaitingDocs('trax', 'Trax'),
  instaworld: instaworldAdapter,
};

export function adapterFor(code: string): CourierAdapter | null {
  return ADAPTERS[code] ?? null;
}

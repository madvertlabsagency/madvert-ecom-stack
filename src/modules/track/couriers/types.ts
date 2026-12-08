import type { Status } from '../status';

/** What a provider can do. Only capabilities backed by official documentation are ever enabled. */
export type Capability =
  | 'verify_connection' | 'fetch_tracking' | 'event_history' | 'status_mapping' | 'webhook_events'
  | 'estimated_delivery' | 'proof_of_delivery' | 'cod_settlements' | 'shipment_charges'
  | 'manual_events' | 'csv_import' | 'polling'
  // Future, disabled until explicitly authorized:
  | 'create_shipment' | 'cancel_shipment' | 'shipping_label' | 'request_pickup';

export interface CourierEvent {
  providerStatus: string;
  canonicalStatus?: Status | null;
  description?: string | null;
  location?: string | null;
  occurredAt: Date;
  estimatedDeliveryAt?: Date | null;
  raw?: unknown;
}

export interface TrackingResult {
  trackingNumber: string;
  events: CourierEvent[];
  estimatedDeliveryAt?: Date | null;
  proofOfDeliveryUrl?: string | null;
}

export interface SettlementRecord {
  trackingNumber: string;
  reference: string;
  settledOn: string | null;
  codAmount: number | null;
  charges: number | null;
  deductions: number | null;
  netAmount: number | null;
}

export interface AdapterContext {
  brandId: string;
  connectionId: string;
  config: Record<string, unknown>;
  secret: (name: string) => Promise<string | null>;
}

export interface CourierAdapter {
  code: string;
  name: string;
  capabilities: Capability[];
  /** 'available' = implemented against documentation; 'awaiting_documentation' = cannot be used yet. */
  integrationStatus: 'available' | 'awaiting_documentation' | 'planned';
  verifyConnection?(ctx: AdapterContext): Promise<{ ok: boolean; message: string }>;
  fetchTracking?(ctx: AdapterContext, trackingNumbers: string[]): Promise<TrackingResult[]>;
  parseWebhook?(ctx: AdapterContext, rawBody: string, headers: Headers): Promise<{ events: (CourierEvent & { trackingNumber: string })[] }>;
  fetchSettlements?(ctx: AdapterContext, since: Date): Promise<SettlementRecord[]>;
  publicTrackingUrl?(trackingNumber: string): string | null;
}

export class AdapterUnavailableError extends Error {
  constructor(public readonly provider: string, reason: string) { super(`${provider}: ${reason}`); }
}

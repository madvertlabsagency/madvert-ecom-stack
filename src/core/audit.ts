import type { Tx } from './db';

export interface AuditEntry {
  organizationId?: string | null;
  brandId?: string | null;
  actorUserId?: string | null;
  actorKind?: 'user' | 'system' | 'webhook' | 'customer';
  action: string;
  entityType?: string;
  entityId?: string;
  details?: Record<string, unknown>;
}

/** Append-only audit trail (core.write_audit). Staff can never update or delete audit rows. */
export async function audit(tx: Tx, e: AuditEntry): Promise<void> {
  await tx`select core.write_audit(${e.organizationId ?? null}, ${e.brandId ?? null}, ${e.actorUserId ?? null}, ${e.actorKind ?? 'system'},
    ${e.action}, ${e.entityType ?? null}, ${e.entityId ?? null}, ${tx.json((e.details ?? {}) as never)})`;
}

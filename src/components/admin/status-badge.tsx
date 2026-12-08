import { Badge } from '@/components/ui';
import { STATUS_META, isStatus } from '@/modules/track/status';

export function StatusBadge({ status }: { status: string }) {
  if (!isStatus(status)) return <Badge>{status}</Badge>;
  const m = STATUS_META[status];
  const tone = status === 'delivered' ? 'ok' : m.returnFlow || status === 'lost' ? 'bad' : m.exception ? 'warn' : status === 'unknown' || status === 'cancelled' ? 'neutral' : 'info';
  return <Badge tone={tone}>{m.label}</Badge>;
}

export function ConnBadge({ status }: { status: string }) {
  const tone = status === 'verified' ? 'ok' : status === 'error' ? 'bad' : status === 'disabled' ? 'neutral' : 'warn';
  const text: Record<string, string> = { verified: 'Verified', error: 'Error', disabled: 'Disabled', pending: 'Not verified', pending_verification: 'Not verified',
    awaiting_credentials: 'Awaiting credentials', awaiting_documentation: 'Awaiting documentation' };
  return <Badge tone={tone}>{text[status] ?? status}</Badge>;
}

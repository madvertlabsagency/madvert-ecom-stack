import * as React from 'react';
import { Badge, Notice } from '@/components/ui';
export { Section, Flash, Help, label } from '@/components/supply/ui';
export { Money, Pct, Num, KV, Tile, Source } from '@/components/growth/ui';

type Tone = 'ok' | 'info' | 'warn' | 'bad' | 'neutral' | 'demo';
const LC: Record<string, [string, Tone]> = {
  prospect: ['Prospect', 'neutral'], new: ['New', 'info'], returning: ['Returning', 'ok'], vip: ['VIP', 'ok'], at_risk: ['At risk', 'warn'], inactive: ['Inactive', 'bad'],
};
export const LifecycleBadge = ({ v }: { v: string | null | undefined }) => { const [l, t] = LC[v ?? 'prospect'] ?? [v ?? '—', 'neutral']; return <Badge tone={t}>{l}</Badge>; };
const ST: Record<string, Tone> = {
  open: 'warn', pending_customer: 'info', escalated: 'bad', resolved: 'ok', closed: 'neutral', urgent: 'bad', high: 'warn', normal: 'neutral', low: 'neutral',
  granted: 'ok', denied: 'neutral', withdrawn: 'bad', unknown: 'neutral', pending: 'warn', approved: 'ok', rejected: 'bad', merged: 'neutral', dismissed: 'neutral',
  delivered: 'ok', in_transit: 'info', rto: 'bad', cancelled: 'neutral', succeeded: 'ok', failed: 'bad', running: 'info', redacted: 'neutral', active: 'ok', completed: 'ok', received: 'warn', no_match: 'neutral',
};
export const Status = ({ s }: { s: string | null | undefined }) => (s ? <Badge tone={ST[s] ?? 'neutral'}>{s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}</Badge> : <span className="text-muted">—</span>);
export function MoneyNotice({ show }: { show: boolean }) {
  return show ? <Notice tone="info">Revenue figures are hidden for your role. Customer counts and rates are still shown. Ask an owner for the CRM manager, Retention marketer or Analyst role if you need them.</Notice> : null;
}
export function Risk({ v }: { v: number | null | undefined }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return <Badge tone={v >= 50 ? 'bad' : v >= 25 ? 'warn' : 'ok'}>{v}</Badge>;
}

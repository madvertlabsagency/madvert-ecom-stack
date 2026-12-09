import * as React from 'react';
import { formatMinor } from '@/modules/profit/money';
import { Badge, Card, Notice } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { CampaignClass } from '@/modules/growth/metrics';

export { Section, Stat, Flash, Help, label } from '@/components/supply/ui';

/** Money in the brand currency. Hidden for roles without the finance capability (they still see counts and ratios). */
export function Money({ v, cur = 'PKR', hide, signed }: { v: number | string | null | undefined; cur?: string; hide?: boolean; signed?: boolean }) {
  if (hide) return <span className="text-muted" title="Needs the finance permission">•••</span>;
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  const n = Math.round(Number(v));
  return <span className={cn('tabular-nums', signed && n < 0 && 'text-red-600 dark:text-red-400')}>{formatMinor(n, cur)}</span>;
}
export const Pct = ({ v, d = 1 }: { v: number | null | undefined; d?: number }) => (v === null || v === undefined ? <span className="text-muted">—</span> : <span className="tabular-nums">{(v * 100).toFixed(d)}%</span>);
export const Ratio = ({ v }: { v: number | null | undefined }) => (v === null || v === undefined ? <span className="text-muted">—</span> : <span className="tabular-nums">{v.toFixed(2)}</span>);
export const Num = ({ v }: { v: number | null | undefined }) => (v === null || v === undefined ? <span className="text-muted">—</span> : <span className="tabular-nums">{Math.round(v).toLocaleString('en-US')}</span>);
/** Change vs comparison period; `good` says which direction is good. */
export function Delta({ v, good = 'up' }: { v: number | null | undefined; good?: 'up' | 'down' }) {
  if (v === null || v === undefined || !Number.isFinite(v)) return <span className="text-[11px] text-muted">—</span>;
  const pos = v >= 0, ok = good === 'up' ? pos : !pos;
  return <span className={cn('text-[11px] font-semibold tabular-nums', Math.abs(v) < 0.005 ? 'text-muted' : ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>{pos ? '▲' : '▼'} {Math.abs(v * 100).toFixed(0)}%</span>;
}

const CLS_TONE: Record<CampaignClass, 'ok' | 'info' | 'warn' | 'bad' | 'neutral'> = { healthy: 'ok', scaling_opportunity: 'info', needs_optimization: 'warn', unprofitable: 'bad', at_risk: 'bad', insufficient_data: 'neutral' };
const CLS_LABEL: Record<CampaignClass, string> = { healthy: 'Healthy', scaling_opportunity: 'Scaling opportunity', needs_optimization: 'Needs optimization', unprofitable: 'Unprofitable', at_risk: 'At risk', insufficient_data: 'Insufficient data' };
export const ClassBadge = ({ c }: { c: CampaignClass }) => <Badge tone={CLS_TONE[c]}>{CLS_LABEL[c]}</Badge>;

const TONES: Record<string, 'ok' | 'info' | 'warn' | 'bad' | 'neutral' | 'demo'> = {
  approved: 'ok', rejected: 'bad', in_review: 'warn', draft: 'neutral', connected: 'ok', demo: 'demo', csv: 'info', error: 'bad', awaiting_credentials: 'neutral', pending_verification: 'warn', disabled: 'neutral',
  confirmed: 'bad', potential: 'warn', healthy: 'ok', insufficient_evidence: 'neutral', planned: 'neutral', running: 'info', completed: 'ok', stopped: 'neutral', winner: 'ok', no_difference: 'neutral', inconclusive: 'warn',
  pending: 'warn', executed: 'ok', failed: 'bad', cancelled: 'neutral', critical: 'bad', warning: 'warn', info: 'info', open: 'warn', acknowledged: 'info', resolved: 'ok',
  passed: 'ok', not_checked: 'neutral', not_applicable: 'neutral', proposed: 'neutral', in_development: 'info', testing: 'info', done: 'ok', hypothesis: 'warn', validated: 'ok',
  ready_to_scale: 'ok', scale_cautiously: 'info', optimize_first: 'warn', inventory_constraint: 'bad', cash_flow_constraint: 'bad', insufficient_data: 'neutral', pass: 'ok', warn: 'warn', fail: 'bad', unknown: 'neutral',
  active: 'ok', todo: 'neutral', doing: 'info', blocked: 'bad', in_production: 'info', scheduled: 'info', published: 'ok', idea: 'neutral', scripting: 'info', production: 'info',
};
export const Status = ({ s }: { s: string | null | undefined }) => (s ? <Badge tone={TONES[s] ?? 'neutral'}>{s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}</Badge> : <span className="text-muted">—</span>);

export function MoneyNotice({ show }: { show: boolean }) {
  return show ? <Notice tone="info">Money figures are hidden for your role. Ask an owner to grant the Marketing manager or Media buyer role if you need them.</Notice> : null;
}
/** Where a figure comes from, so nobody confuses platform numbers with store or delivered numbers. */
export function Source({ children }: { children: React.ReactNode }) { return <span className="ml-1 rounded bg-canvas px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">{children}</span>; }
export function KV({ k, v }: { k: React.ReactNode; v: React.ReactNode }) { return <div className="flex justify-between gap-4 border-b border-line py-1.5 text-sm last:border-0"><span className="text-muted">{k}</span><span className="text-right font-semibold">{v}</span></div>; }
export function Tile({ label, value, delta, hint, href, tone }: { label: string; value: React.ReactNode; delta?: React.ReactNode; hint?: string; href?: string; tone?: 'bad' | 'warn' | 'ok' }) {
  const body = (
    <Card className={cn('h-full p-4 transition-colors hover:border-electric', tone === 'bad' && 'border-red-300', tone === 'warn' && 'border-amber-300')}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-lg font-extrabold">{value}</p>
      <div className="mt-0.5 flex items-center justify-between gap-2">{delta}{hint && <span className="text-[10px] text-muted">{hint}</span>}</div>
    </Card>
  );
  return href ? <a href={href} className="block">{body}</a> : body;
}

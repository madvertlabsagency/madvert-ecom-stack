import * as React from 'react';
import { q } from '@/modules/supply/qty';
import { display, type BaseUnit } from '@/modules/supply/units';
import { formatMinor } from '@/modules/profit/money';
import { Badge, Card, Notice } from '@/components/ui';
import { cn } from '@/lib/utils';

/** Quantity with its unit (kg for large gram amounts). Accepts a numeric string or a number. */
export function Qty({ v, unit, className }: { v: string | number | null | undefined; unit: string; className?: string }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  const n = typeof v === 'number' ? q(v.toFixed(6)) : q(v);
  return <span className={cn('tabular-nums', n === 0n && 'text-muted', className)}>{display(n, unit as BaseUnit)}</span>;
}
export function Money({ v, cur = 'PKR' }: { v: number | string | null | undefined; cur?: string }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return <span className="tabular-nums">{formatMinor(Math.round(Number(v)), cur)}</span>;
}
export function Flash({ sp }: { sp: Record<string, string | undefined> }) {
  return <>{sp.ok && <Notice tone="ok">{sp.ok}</Notice>}{sp.err && <Notice tone="bad">{sp.err}</Notice>}</>;
}
export function Section({ title, description, children, action, id }: { title: string; description?: React.ReactNode; children: React.ReactNode; action?: React.ReactNode; id?: string }) {
  return (
    <Card className="mb-6" id={id}>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div><h2 className="text-sm font-bold">{title}</h2>{description && <p className="mt-0.5 max-w-3xl text-xs text-muted">{description}</p>}</div>{action}
      </div>
      {children}
    </Card>
  );
}
export function Stat({ label, value, hint, href, tone }: { label: string; value: React.ReactNode; hint?: string; href?: string; tone?: 'bad' | 'warn' | 'ok' }) {
  const body = (
    <Card className={cn('h-full p-4 transition-colors hover:border-electric', tone === 'bad' && 'border-red-300', tone === 'warn' && 'border-amber-300')}>
      <p className="text-xs font-semibold text-muted" title={hint}>{label}</p>
      <p className="mt-1 text-xl font-extrabold">{value}</p>
      {hint && <p className="mt-1 text-[11px] leading-snug text-muted">{hint}</p>}
    </Card>
  );
  return href ? <a href={href} className="block">{body}</a> : body;
}
const TONE: Record<string, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  draft: 'neutral', approval_required: 'warn', approved: 'info', sent: 'info', confirmed: 'info', in_production: 'info', ready: 'info', partially_dispatched: 'info', dispatched: 'info',
  in_transit: 'info', partially_received: 'warn', received: 'ok', closed: 'neutral', cancelled: 'neutral', disputed: 'bad', reconciled: 'ok',
  awaiting: 'warn', under_testing: 'warn', conditional: 'warn', rejected: 'bad', reported: 'warn', materials_reserved: 'info', in_progress: 'info', quality_control: 'warn', released: 'ok',
  pending: 'warn', informational: 'neutral', accepted: 'ok', open: 'warn', active: 'ok', planned: 'neutral', inactive: 'neutral',
  stockout: 'bad', critical: 'bad', reorder: 'warn', watch: 'warn', ok: 'ok', excess: 'info', no_data: 'neutral', not_required: 'neutral', quarantined: 'bad', recalled: 'bad',
};
export const label = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const StatusBadge = ({ s }: { s: string }) => <Badge tone={TONE[s] ?? 'neutral'}>{label(s)}</Badge>;
export const KIND_LABEL: Record<string, string> = { raw_material: 'Raw material', ingredient: 'Ingredient', packaging: 'Packaging', consumable: 'Consumable', finished_good: 'Finished product', bundle: 'Bundle', sample: 'Sample' };
export function Help({ children }: { children: React.ReactNode }) {
  return <details className="mb-4 rounded-lg border border-line bg-canvas px-4 py-2 text-xs text-muted"><summary className="cursor-pointer font-semibold">What do these numbers mean?</summary><div className="mt-2 space-y-1">{children}</div></details>;
}

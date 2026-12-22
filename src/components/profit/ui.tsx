import * as React from 'react';
import { formatMinor, formatBp } from '@/modules/profit/money';
import { PRESETS, type Period } from '@/modules/profit/periods';
import { Badge, Card, Notice } from '@/components/ui';
import { cn } from '@/lib/utils';

export function Money({ v, cur = 'PKR', className }: { v: number | null | undefined; cur?: string; className?: string }) {
  if (v === null || v === undefined) return <span className="text-muted">—</span>;
  return <span className={cn('tabular-nums', v < 0 && 'text-bad', className)}>{formatMinor(v, cur)}</span>;
}
export const Pct = ({ bp }: { bp: number | null }) => <span className="tabular-nums">{formatBp(bp)}</span>;

export function Flash({ sp }: { sp: Record<string, string | undefined> }) {
  return <>{sp.ok && <Notice tone="ok">{sp.ok}</Notice>}{sp.err && <Notice tone="bad">{sp.err}</Notice>}</>;
}

/** Headline number. `href` drills down into the records behind it; `hint` explains it in plain words. */
export function Kpi({ label, value, cur, hint, href, sub, tone }: { label: string; value: number | null; cur: string; hint: string; href?: string; sub?: React.ReactNode; tone?: 'provisional' }) {
  const body = (
    <Card className="h-full p-4 transition-colors hover:border-electric">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-muted" title={hint}>{label}</p>
        {tone === 'provisional' && <Badge tone="warn" title="Some costs are missing, so this may be overstated">Provisional</Badge>}
      </div>
      <p className="mt-1 text-xl font-extrabold"><Money v={value} cur={cur} /></p>
      <p className="mt-1 text-[11px] leading-snug text-muted">{sub ?? hint}</p>
    </Card>
  );
  return href ? <a href={href} className="block">{body}</a> : body;
}

export function PeriodPicker({ period, action, extra }: { period: Period; action: string; extra?: Record<string, string> }) {
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      {extra && Object.entries(extra).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label className="grid gap-1 text-[11px] font-semibold text-muted">Period
        <select name="preset" defaultValue={period.preset} className="h-8 rounded-lg border border-line bg-surface px-2 text-xs">
          {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-[11px] font-semibold text-muted">From<input type="date" name="from" defaultValue={period.from} className="h-8 rounded-lg border border-line bg-surface px-2 text-xs" /></label>
      <label className="grid gap-1 text-[11px] font-semibold text-muted">To<input type="date" name="to" defaultValue={period.to} className="h-8 rounded-lg border border-line bg-surface px-2 text-xs" /></label>
      <button className="h-8 rounded-lg border border-line px-3 text-xs font-semibold">Show</button>
      <span className="pb-1.5 text-xs text-muted">{period.label}: {period.from} to {period.to}</span>
    </form>
  );
}

export function Section({ title, description, children, action }: { title: string; description?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <Card className="mb-6">
      <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div><h2 className="text-sm font-bold">{title}</h2>{description && <p className="mt-0.5 text-xs text-muted">{description}</p>}</div>{action}
      </div>
      {children}
    </Card>
  );
}

export const StatusBadge = ({ status }: { status: string }) => {
  const tone = ({ posted: 'ok', void: 'neutral', pending_approval: 'warn', draft: 'neutral', missing: 'warn', complete: 'ok' } as const)[status as 'posted'] ?? 'neutral';
  const label = ({ posted: 'Posted', void: 'Voided', pending_approval: 'Needs approval', draft: 'Draft', missing: 'Cost missing', complete: 'Cost known' } as Record<string, string>)[status] ?? status;
  return <Badge tone={tone}>{label}</Badge>;
};

export const KIND_LABEL: Record<string, string> = {
  sale: 'Sale', expense: 'Expense', purchase: 'Stock purchase', asset_purchase: 'Asset purchase', supplier_payment: 'Supplier payment', customer_payment: 'Payment received',
  capital: 'Capital added', withdrawal: 'Owner withdrawal', transfer: 'Transfer', opening_balance: 'Opening balance', return: 'Return / refund', stock_loss: 'Stock loss',
  cost_adjustment: 'Cost adjustment', manual_journal: 'Manual journal',
};

/** Native select options for money accounts. */
export function AccountOptions({ accounts }: { accounts: { id: string; name: string }[] }) {
  return <>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</>;
}

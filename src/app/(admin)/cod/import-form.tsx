'use client';
import { useActionState } from 'react';
import type { ImportReport } from '@/modules/track/csv';

type R = ImportReport & { batchId?: string };
export function SettlementForm({ action, connections }: { action: (p: R | null, f: FormData) => Promise<R>; connections: { id: string; label: string }[] }) {
  const [report, formAction, pending] = useActionState(action, null);
  const cls = 'h-9 rounded-lg border border-line bg-surface px-3 text-sm';
  return (
    <div className="grid gap-3">
      <form action={formAction} className="grid gap-3 md:grid-cols-3">
        <label className="grid gap-1 text-xs font-semibold text-muted">Courier<select name="courier_connection_id" className={cls}><option value="">Not specified</option>{connections.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-semibold text-muted">Payout reference<input name="reference" required className={cls} placeholder="Bank / courier payout ID" /></label>
        <label className="grid gap-1 text-xs font-semibold text-muted">Payout date<input name="settled_on" type="date" required className={cls} /></label>
        <label className="grid gap-1 text-xs font-semibold text-muted">Settlement CSV<input name="file" type="file" accept=".csv" required className="text-sm" /></label>
        <label className="grid gap-1 text-xs font-semibold text-muted">Evidence (statement PDF/image, optional)<input name="evidence" type="file" accept=".pdf,image/*" className="text-sm" /></label>
        <div className="flex items-end"><button disabled={pending} className="h-9 rounded-xl fill-accent px-4 text-sm font-semibold text-white disabled:opacity-50">{pending ? 'Importing…' : 'Import settlement'}</button></div>
      </form>
      {report && <div className="rounded-lg border border-line p-3 text-sm"><p className="font-semibold">{report.succeeded} of {report.total} lines matched{report.failed ? `, ${report.failed} need attention` : ''}.</p>
        <ul className="mt-2 max-h-60 overflow-y-auto text-xs">{report.rows.map((r) => <li key={r.row} className={r.ok ? 'text-muted' : 'text-red-600'}>Row {r.row}: {r.message}</li>)}</ul></div>}
    </div>
  );
}

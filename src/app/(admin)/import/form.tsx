'use client';
import { useActionState } from 'react';
import type { ImportReport } from '@/modules/track/csv';

export function ImportForm({ action }: { action: (prev: ImportReport | null, f: FormData) => Promise<ImportReport | null> }) {
  const [report, formAction, pending] = useActionState(action, null);
  return (
    <div className="grid gap-4">
      <form action={formAction} className="flex flex-wrap items-center gap-3">
        <input type="file" name="file" accept=".csv,text/csv" required className="text-sm" />
        <button disabled={pending} className="h-9 rounded-xl fill-accent px-4 text-sm font-semibold text-white disabled:opacity-50">{pending ? 'Importing…' : 'Import'}</button>
      </form>
      {report && (
        <div className="rounded-lg border border-line p-3 text-sm">
          <p className="font-semibold">{report.succeeded} of {report.total} rows imported{report.failed ? `, ${report.failed} failed` : ''}.</p>
          <ul className="mt-2 max-h-80 overflow-y-auto text-xs">
            {report.rows.map((r) => <li key={r.row} className={r.ok ? 'text-muted' : 'text-red-600'}>Row {r.row}: {r.message}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

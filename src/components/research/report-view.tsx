import type { ReportDoc } from '@/modules/profit/report-docs';
import { Table, Td, Th } from '@/components/ui';
import { Section } from '@/components/research/ui';
import { PrintButton } from '@/components/growth/client';

/** On-screen rendering of a ReportDoc: the same rows the PDF, Excel and CSV exports contain. */
export function ReportView({ doc }: { doc: ReportDoc }) {
  return (
    <Section title={doc.title} description={`${doc.brand} · ${doc.periodLabel} · ${doc.status}`} action={<PrintButton />}>
      <Table><thead><tr>{doc.columns.map((c, i) => <Th key={i} className={c.kind !== 'text' ? 'text-right' : ''}>{c.label}</Th>)}</tr></thead>
        <tbody>{doc.rows.map((r, i) => <tr key={i} className={r.style === 'heading' ? 'bg-canvas font-bold' : r.style ? 'font-semibold' : ''}>{r.cells.map((v, j) => <Td key={j} className={`${doc.columns[j]?.kind !== 'text' ? 'text-right' : ''} max-w-md text-xs`}>{v ?? ''}</Td>)}</tr>)}</tbody></Table>
      {doc.summary.length > 0 && <p className="px-5 pt-3 text-xs">{doc.summary.map((s) => `${s.label}: ${s.value}`).join(' · ')}</p>}
      {doc.notes.length > 0 && <ul className="list-disc space-y-1 px-9 py-4 text-xs text-muted">{doc.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
    </Section>
  );
}

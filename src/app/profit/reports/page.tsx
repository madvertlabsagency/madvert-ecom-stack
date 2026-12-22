import { staffAction } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { resolvePeriod } from '@/modules/profit/periods';
import { buildReport, REPORTS, type ReportKey } from '@/modules/profit/report-docs';
import { formatMinor } from '@/modules/profit/money';
import { Badge, Card, LinkButton, PageHeader } from '@/components/ui';
import { PeriodPicker, Section } from '@/components/profit/ui';
import { PrintButton } from './print-button';

export const metadata = { title: 'Reports' };

export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const key = (sp.r && sp.r in REPORTS ? sp.r : 'pnl') as Exclude<ReportKey, 'vendor-statement'>;
  const period = resolvePeriod(sp, staff.brand.timezone, staff.settings.fiscal_year_start_month);
  const doc = await staffAction(staff.userId, staff.brand.id, 'finance', (tx) => buildReport(tx, key, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.reporting_currency, from: period.from, to: period.to, timezone: staff.brand.timezone }));
  const q = `from=${period.from}&to=${period.to}&preset=custom`;
  const fmt = (v: string | number | null, kind: string) => (v === null ? '' : kind === 'money' && typeof v === 'number' ? formatMinor(v, doc.currency, { symbol: false }) : String(v));
  return (
    <>
      <PageHeader title="Reports" description="Management reports from the posted ledger. Downloads are generated from the same figures you see here." />
      <div className="mb-4 flex flex-wrap gap-2 print:hidden">
        {Object.entries(REPORTS).map(([k, l]) => <LinkButton key={k} size="sm" variant={k === key ? 'default' : 'outline'} href={`/profit/reports?r=${k}&${q}`}>{l.replace(' (for accountant review)', '')}</LinkButton>)}
      </div>
      <div className="mb-4 print:hidden"><PeriodPicker period={period} action="/profit/reports" extra={{ r: key }} /></div>
      <Section title={doc.title} description={`${doc.brand} · ${doc.periodLabel} · ${doc.currency} · generated ${doc.generatedAt}`}
        action={<div className="flex flex-wrap gap-2 print:hidden">
          <LinkButton size="sm" variant="accent" href={`/profit/export/${key}?format=pdf&${q}`}>Download PDF</LinkButton>
          <LinkButton size="sm" variant="outline" href={`/profit/export/${key}?format=xlsx&${q}`}>Download Excel</LinkButton>
          <LinkButton size="sm" variant="outline" href={`/profit/export/${key}?format=csv&${q}`}>Export CSV</LinkButton>
          <LinkButton size="sm" variant="outline" href="/profit/integrations#sheets">Open Google Sheet</LinkButton>
          <PrintButton />
        </div>}>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <Badge tone={/provisional|out of|not/i.test(doc.status) ? 'warn' : 'info'}>{doc.status}</Badge>
          {doc.summary.map((s) => <span key={s.label} className="text-xs text-muted">{s.label}: <strong className="text-ink">{s.kind === 'money' && typeof s.value === 'number' ? formatMinor(s.value, doc.currency) : String(s.value)}</strong></span>)}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>{doc.columns.map((c) => <th key={c.label} className={`border-b border-line px-4 py-2 text-[11px] font-bold uppercase tracking-wide text-muted ${c.kind === 'text' ? 'text-left' : 'text-right'}`}>{c.label}</th>)}</tr></thead>
            <tbody>{doc.rows.map((r, i) => (
              <tr key={i} className={r.style === 'total' ? 'border-t-2 border-ink font-extrabold' : r.style ? 'font-bold' : ''}>
                {r.cells.map((v, j) => <td key={j} className={`border-b border-line px-4 py-2 ${doc.columns[j]!.kind === 'text' ? '' : 'text-right tabular-nums'} ${typeof v === 'number' && v < 0 && doc.columns[j]!.kind === 'money' ? 'text-bad' : ''}`} style={j === 0 && r.indent ? { paddingLeft: 16 + r.indent * 16 } : undefined}>{fmt(v, doc.columns[j]!.kind)}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </Section>
      {doc.notes.length > 0 && <Card className="p-4 text-xs text-muted"><p className="mb-1 font-semibold">Notes and assumptions</p><ul className="list-disc pl-4">{doc.notes.map((n) => <li key={n}>{n}</li>)}</ul></Card>}
    </>
  );
}

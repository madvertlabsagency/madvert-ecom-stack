import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { buildGrowthReport, GROWTH_REPORTS, reportRange, type GrowthReportKey } from '@/modules/growth/reports';
import { LinkButton, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Section } from '@/components/growth/ui';
import { PrintButton } from '@/components/growth/client';

export const metadata = { title: 'Reports' };
const DESC: Record<GrowthReportKey, string> = {
  daily: 'Yesterday vs the day before, with campaign status and the briefing.', weekly: 'Last 7 complete days vs the 7 before.', monthly: 'Last full month vs the month before.',
  campaigns: 'Last 30 days: spend, orders, CPA vs break-even, ROAS views, RTO and contribution per campaign.', creatives: 'Last 30 days by creative, with fatigue status.', experiments: 'Every experiment with result and decision.', alerts: 'Open alerts with owners.',
};
export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const key = (sp.r && sp.r in GROWTH_REPORTS ? sp.r : 'weekly') as GrowthReportKey;
  const canView = staff.caps.finance || ['experiments', 'alerts'].includes(key);
  const doc = canView ? await read(staff, (tx) => buildGrowthReport(tx, key, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.currency, today: staff.today })) : null;
  return (
    <>
      <PageHeader title="Reports & export center" description="Every report renders the same on screen, in PDF, Excel and CSV. Google Sheets mirroring is in Integrations." />
      <Flash sp={sp} />
      <Section title="Reports">
        <Table><thead><tr><Th>Report</Th><Th>Period</Th><Th>Download</Th></tr></thead>
          <tbody>{(Object.keys(GROWTH_REPORTS) as GrowthReportKey[]).map((k) => { const r = reportRange(k, staff.today); return (
            <tr key={k}><Td><a className={`font-semibold ${k === key ? 'text-navy dark:text-white' : 'text-electric'}`} href={`/marketing/reports?r=${k}`}>{GROWTH_REPORTS[k]}</a><div className="text-[11px] text-muted">{DESC[k]}</div></Td><Td className="whitespace-nowrap text-xs">{['experiments', 'alerts'].includes(k) ? 'Current' : `${r.from} → ${r.to}`}</Td>
              <Td className="whitespace-nowrap">{['pdf', 'xlsx', 'csv'].map((f) => <LinkButton key={f} href={`/marketing/export/${k}?format=${f}`} size="sm" variant="ghost">{f.toUpperCase()}</LinkButton>)}</Td></tr>); })}</tbody></Table>
      </Section>
      {doc && <Section title={doc.title} description={`${doc.brand} · ${doc.periodLabel} · ${doc.status}`} action={<PrintButton />}>
        <Table><thead><tr>{doc.columns.map((c, i) => <Th key={i} className={c.kind !== 'text' ? 'text-right' : ''}>{c.label}</Th>)}</tr></thead>
          <tbody>{doc.rows.map((r, i) => <tr key={i} className={r.style === 'heading' ? 'bg-canvas font-bold' : r.style ? 'font-semibold' : ''}>{r.cells.map((v, j) => <Td key={j} className={doc.columns[j]!.kind !== 'text' ? 'text-right' : ''} style={j === 0 && r.indent ? { paddingLeft: 16 + r.indent * 16 } : undefined}>{doc.columns[j]!.kind === 'money' && typeof v === 'number' ? <Money v={v} cur={doc.currency} signed /> : v ?? ''}</Td>)}</tr>)}</tbody></Table>
        {doc.notes.length > 0 && <ul className="list-disc space-y-1 px-9 py-4 text-xs text-muted">{doc.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
      </Section>}
      {!canView && <p className="text-sm text-muted">This report contains money figures and needs the finance permission.</p>}
    </>
  );
}

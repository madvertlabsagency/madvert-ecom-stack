import { requireResearch, read } from '@/modules/research/context';
import { buildResearchReport, RESEARCH_REPORTS, type ResearchReportKey } from '@/modules/research/reports';
import { LinkButton, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section } from '@/components/research/ui';
import { ReportView } from '@/components/research/report-view';

export const metadata = { title: 'Reports' };
const DESC: Record<ResearchReportKey, string> = {
  opportunities: 'Every opportunity with score, coverage, verdict and stage.', validation: 'One opportunity end to end: open it from the opportunity page.', competitors: 'Competitor profiles; third-party figures are labelled estimates.',
  pricing: 'Every recorded price, discount, offer, availability and launch change.', ads: 'Recorded public ads with hooks, angles, offers and patterns.', voc: 'Theme frequency for our customers, competitor customers and the market, with verbatim masked examples.',
  avatars: 'Avatars with hypothesis or validated status.', markets: 'Market comparison per opportunity.', suppliers: 'Supplier candidates and their verification status.', development: 'Development pipeline and checklist progress.',
  evidence: 'The evidence and compliance repository.', tasks: 'Research agent tasks with budgets, usage and cost.',
};
export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const key = (sp.r && sp.r in RESEARCH_REPORTS && sp.r !== 'validation' ? sp.r : 'opportunities') as ResearchReportKey;
  const doc = await read(staff, (tx) => buildResearchReport(tx, key, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.currency, today: staff.today, finance: staff.caps.finance }));
  return (
    <>
      <PageHeader title="Reports & export center" description="Every report renders the same on screen, in PDF, Excel and CSV, and states its sources and limitations. Money columns are hidden without the finance permission." />
      <Flash sp={sp} />
      <Section title="Reports">
        <Table><thead><tr><Th>Report</Th><Th>Download</Th></tr></thead>
          <tbody>{(Object.keys(RESEARCH_REPORTS) as ResearchReportKey[]).filter((k) => k !== 'validation').map((k) => (
            <tr key={k}><Td><a className={`font-semibold ${k === key ? 'text-navy dark:text-white' : 'text-electric'}`} href={`/research/reports?r=${k}`}>{RESEARCH_REPORTS[k]}</a><div className="text-[11px] text-muted">{DESC[k]}</div></Td>
              <Td className="whitespace-nowrap">{['pdf', 'xlsx', 'csv'].map((f) => <LinkButton key={f} href={`/research/export?report=${k}&format=${f}`} size="sm" variant="ghost">{f.toUpperCase()}</LinkButton>)}</Td></tr>))}</tbody></Table>
        <p className="px-5 py-3 text-xs text-muted">The Google Sheets workbook “Research Master” is not built yet; use the Excel exports meanwhile (see the feature checklist).</p>
      </Section>
      <ReportView doc={doc} />
    </>
  );
}

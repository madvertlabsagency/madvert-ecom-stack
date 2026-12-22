import { requireEngage } from '@/modules/engage/context';
import { ENGAGE_REPORTS } from '@/modules/engage/reports';
import { LinkButton, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section } from '@/components/engage/ui';

export const metadata = { title: 'Export center' };
export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  return (
    <>
      <PageHeader title="Export center" description="Branded PDF, Excel and CSV. Customer lists are pseudonymous (code, first name, city, stage); contact details never leave through an export. Every download is recorded in the audit log." />
      <Flash sp={sp} />
      <Section title="Reports">
        <Table><thead><tr><Th>Report</Th><Th>Download</Th></tr></thead>
          <tbody>{Object.entries(ENGAGE_REPORTS).map(([k, v]) => <tr key={k}><Td className="font-semibold">{v}</Td><Td><div className="flex gap-1">{['pdf', 'xlsx', 'csv'].map((f) => <LinkButton key={f} size="sm" variant="outline" href={`/customers/export/${k}?format=${f}`}>{f.toUpperCase()}</LinkButton>)}</div></Td></tr>)}</tbody></Table>
        <p className="px-5 py-3 text-xs text-muted">{staff.caps.finance ? 'Revenue columns are included.' : 'Revenue columns are left out for your role.'} Segment exports are on each segment page. Google Sheets sync (“Customer Growth Master”) is planned for Phase 7.</p>
      </Section>
    </>
  );
}

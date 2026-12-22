import { requireSupply } from '@/modules/supply/context';
import { LinkButton, PageHeader, Table, Td } from '@/components/ui';
import { Section } from '@/components/supply/ui';
import { SUPPLY_REPORTS } from '@/modules/supply/reports';

export const metadata = { title: 'Export center' };
export default async function Reports() {
  const staff = await requireSupply();
  return (
    <>
      <PageHeader title="Export center" description={`${staff.brand.name}. Branded PDF documents (not screenshots), Excel and CSV. Purchase orders have their own PDF on each order page. Google Sheets sync for Supply is not built yet (see the feature checklist).`} />
      <Section title="Reports">
        <Table><tbody>{Object.entries(SUPPLY_REPORTS).map(([k, l]) => <tr key={k}><Td className="font-semibold">{l}</Td><Td className="text-right"><div className="flex justify-end gap-2">
          <LinkButton size="sm" variant="outline" href={`/supply/reports/${k}?format=pdf`}>PDF</LinkButton><LinkButton size="sm" variant="outline" href={`/supply/reports/${k}?format=xlsx`}>Excel</LinkButton><LinkButton size="sm" variant="outline" href={`/supply/reports/${k}?format=csv`}>CSV</LinkButton></div></Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

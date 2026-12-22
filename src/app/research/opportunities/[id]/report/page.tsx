import { notFound } from 'next/navigation';
import { requireResearch, read } from '@/modules/research/context';
import { buildResearchReport } from '@/modules/research/reports';
import { LinkButton, PageHeader } from '@/components/ui';
import { ReportView } from '@/components/research/report-view';

export const metadata = { title: 'Validation report' };
export default async function ValidationReport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireResearch();
  const doc = await read(staff, (tx) => buildResearchReport(tx, 'validation', { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.currency, today: staff.today, id, finance: staff.caps.finance })).catch(() => null);
  if (!doc) notFound();
  return (
    <>
      <PageHeader title="Product validation report" description="Score, validation answers, feasibility estimates, evidence with sources, suppliers and markets in one document."
        actions={<>{['pdf', 'xlsx', 'csv'].map((f) => <LinkButton key={f} href={`/research/export?report=validation&id=${id}&format=${f}`} size="sm" variant="outline">{f.toUpperCase()}</LinkButton>)}<LinkButton href={`/research/opportunities/${id}`} size="sm" variant="ghost">Back</LinkButton></>} />
      <ReportView doc={doc} />
    </>
  );
}

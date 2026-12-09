import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/core/audit';
import { supplyAction } from '@/modules/supply/access';
import { requireSupply } from '@/modules/supply/context';
import { buildSupplyReport, SUPPLY_REPORTS, type SupplyReportKey } from '@/modules/supply/reports';
import { toCsv, toPdf, toXlsx } from '@/modules/profit/export';

/** Downloads (PDF, Excel, CSV). Read permission is checked in the database and every export is audited. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  if (!(report in SUPPLY_REPORTS)) return new NextResponse('Unknown report', { status: 404 });
  const staff = await requireSupply();
  const format = ['pdf', 'xlsx', 'csv'].includes(req.nextUrl.searchParams.get('format') ?? '') ? req.nextUrl.searchParams.get('format')! : 'pdf';
  const doc = await supplyAction(staff.userId, staff.brand.id, 'read', async (tx) => {
    const d = await buildSupplyReport(tx, report as SupplyReportKey, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.currency, today: staff.today, isDemo: staff.settings.is_demo });
    await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'supply.report.exported', details: { report, format } });
    return d;
  });
  const name = `${staff.brand.slug}-supply-${report}-${staff.today}`;
  const h = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  if (format === 'csv') return new NextResponse(toCsv(doc), { headers: { ...h, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` } });
  if (format === 'xlsx') return new NextResponse(new Uint8Array(await toXlsx(doc)), { headers: { ...h, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` } });
  return new NextResponse(new Uint8Array(await toPdf(doc)), { headers: { ...h, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}.pdf"` } });
}

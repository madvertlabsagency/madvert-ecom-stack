import { NextResponse, type NextRequest } from 'next/server';
import { staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { requireFinance } from '@/modules/profit/context';
import { resolvePeriod } from '@/modules/profit/periods';
import { buildReport, REPORTS, type ReportKey } from '@/modules/profit/report-docs';
import { toCsv, toPdf, toXlsx } from '@/modules/profit/export';

/** Downloads. Finance permission is checked in the database (staffAction) and every export is audited. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  const key = report as ReportKey;
  if (!(key in REPORTS) && key !== 'vendor-statement') return new NextResponse('Unknown report', { status: 404 });
  const staff = await requireFinance();
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const format = ['pdf', 'xlsx', 'csv'].includes(sp.format ?? '') ? sp.format! : 'pdf';
  const period = resolvePeriod({ preset: sp.preset ?? (sp.from ? 'custom' : 'month'), from: sp.from, to: sp.to }, staff.brand.timezone, staff.settings.fiscal_year_start_month);
  const vendorId = sp.vendor && /^[0-9a-f-]{36}$/.test(sp.vendor) ? sp.vendor : undefined;
  if (key === 'vendor-statement' && !vendorId) return new NextResponse('Missing vendor', { status: 400 });
  const doc = await staffAction(staff.userId, staff.brand.id, 'finance', async (tx) => {
    const d = await buildReport(tx, key, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.reporting_currency, from: period.from, to: period.to, timezone: staff.brand.timezone, vendorId });
    await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'profit.report.exported', details: { report: key, format, from: period.from, to: period.to } });
    return d;
  });
  const name = `${staff.brand.slug}-${key}-${period.from}-to-${period.to}`.replace(/[^a-z0-9-]/gi, '-');
  const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  if (format === 'csv') return new NextResponse(toCsv(doc), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` } });
  if (format === 'xlsx') return new NextResponse(new Uint8Array(await toXlsx(doc)), { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` } });
  return new NextResponse(new Uint8Array(await toPdf(doc)), { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `${sp.inline ? 'inline' : 'attachment'}; filename="${name}.pdf"` } });
}

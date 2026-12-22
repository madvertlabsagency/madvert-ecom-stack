import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/core/audit';
import { growthAction } from '@/modules/growth/access';
import { requireGrowth } from '@/modules/growth/context';
import { buildGrowthReport, GROWTH_REPORTS, type GrowthReportKey } from '@/modules/growth/reports';
import { toCsv, toPdf, toXlsx } from '@/modules/profit/export';

/** Marketing downloads (same renderer as Madvert Profit). Money reports need the finance capability; every export is audited. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  if (!(report in GROWTH_REPORTS)) return new NextResponse('Unknown report', { status: 404 });
  const key = report as GrowthReportKey;
  const staff = await requireGrowth();
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const format = ['pdf', 'xlsx', 'csv'].includes(sp.format ?? '') ? sp.format! : 'pdf';
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const range = sp.from && sp.to && iso.test(sp.from) && iso.test(sp.to) && sp.from <= sp.to ? { from: sp.from, to: sp.to } : undefined;
  const cap = ['experiments', 'alerts'].includes(key) ? 'read' : 'finance';
  let doc;
  try {
    doc = await growthAction(staff.userId, staff.brand.id, cap, async (tx) => {
      const d = await buildGrowthReport(tx, key, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.currency, today: staff.today, range });
      await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'growth.report.exported', details: { report: key, format, range: d.periodLabel } });
      return d;
    });
  } catch (e) { return new NextResponse((e as Error).message, { status: 403 }); }
  const name = `${staff.brand.slug}-marketing-${key}-${staff.today}`.replace(/[^a-z0-9-]/gi, '-');
  const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  if (format === 'csv') return new NextResponse(toCsv(doc), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` } });
  if (format === 'xlsx') return new NextResponse(new Uint8Array(await toXlsx(doc)), { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` } });
  return new NextResponse(new Uint8Array(await toPdf(doc)), { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `${sp.inline ? 'inline' : 'attachment'}; filename="${name}.pdf"` } });
}

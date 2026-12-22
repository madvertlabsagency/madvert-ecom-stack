import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/core/audit';
import { engageAction } from '@/modules/engage/access';
import { requireEngage } from '@/modules/engage/context';
import { buildEngageReport, ENGAGE_REPORTS, type EngageReportKey } from '@/modules/engage/reports';
import { toCsv, toPdf, toXlsx } from '@/modules/profit/export';

/** Engage downloads (same renderer as Profit and Growth). Pseudonymous only; money columns need 'finance'. Every export is audited. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  if (!(report in ENGAGE_REPORTS)) return new NextResponse('Unknown report', { status: 404 });
  const key = report as EngageReportKey;
  const staff = await requireEngage();
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const format = ['pdf', 'xlsx', 'csv'].includes(sp.format ?? '') ? sp.format! : 'pdf';
  const segmentId = sp.segment && /^[0-9a-f-]{36}$/.test(sp.segment) ? sp.segment : null;
  let doc;
  try {
    doc = await engageAction(staff.userId, staff.brand.id, 'read', async (tx) => {
      const d = await buildEngageReport(tx, key, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.currency, today: staff.today, timezone: staff.brand.timezone,
        rules: staff.settings.rules, money: staff.caps.finance, segmentId, isDemo: staff.settings.is_demo });
      await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'engage.report.exported', details: { report: key, format, segmentId, rows: d.rows.length } });
      return d;
    });
  } catch (e) { return new NextResponse((e as Error).message, { status: 403 }); }
  const name = `${staff.brand.slug}-customers-${key}-${staff.today}`.replace(/[^a-z0-9-]/gi, '-');
  const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  if (format === 'csv') return new NextResponse(toCsv(doc), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` } });
  if (format === 'xlsx') return new NextResponse(new Uint8Array(await toXlsx(doc)), { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` } });
  return new NextResponse(new Uint8Array(await toPdf(doc)), { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}.pdf"` } });
}

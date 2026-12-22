import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/core/audit';
import { researchAction } from '@/modules/research/access';
import { requireResearch } from '@/modules/research/context';
import { buildResearchReport, RESEARCH_REPORTS, type ResearchReportKey } from '@/modules/research/reports';
import { toCsv, toPdf, toXlsx } from '@/modules/profit/export';

/** Research downloads (same renderer as Profit and Growth). Money columns are masked without the finance capability; every export is audited. */
export async function GET(req: NextRequest) {
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  if (!sp.report || !(sp.report in RESEARCH_REPORTS)) return new NextResponse('Unknown report', { status: 404 });
  const key = sp.report as ResearchReportKey;
  const id = sp.id && /^[0-9a-f-]{36}$/.test(sp.id) ? sp.id : null;
  const staff = await requireResearch();
  const format = ['pdf', 'xlsx', 'csv'].includes(sp.format ?? '') ? sp.format! : 'pdf';
  let doc;
  try {
    doc = await researchAction(staff.userId, staff.brand.id, 'read', async (tx) => {
      const d = await buildResearchReport(tx, key, { brandId: staff.brand.id, brandName: staff.brand.name, currency: staff.settings.currency, today: staff.today, id, finance: staff.caps.finance });
      await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'research.report.exported', details: { report: key, format, id } });
      return d;
    });
  } catch (e) { return new NextResponse((e as Error).message, { status: 403 }); }
  const name = `${staff.brand.slug}-research-${key}-${staff.today}`.replace(/[^a-z0-9-]/gi, '-');
  const headers: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
  if (format === 'csv') return new NextResponse(toCsv(doc), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` } });
  if (format === 'xlsx') return new NextResponse(new Uint8Array(await toXlsx(doc)), { headers: { ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"` } });
  return new NextResponse(new Uint8Array(await toPdf(doc)), { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `${sp.inline ? 'inline' : 'attachment'}; filename="${name}.pdf"` } });
}

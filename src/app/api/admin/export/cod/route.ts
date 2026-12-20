import { zonedDayRange } from '@/lib/utils';
import { getStaff, can } from '@/core/auth';
import { asUser } from '@/core/db';
import { codExportRows } from '@/modules/track/cod';
import { toCsv } from '@/modules/track/csv';

export const dynamic = 'force-dynamic';

/** Finance OS export adapter: CSV (default) or JSON (?format=json). Read-only; no ledger postings. */
export async function GET(req: Request) {
  const staff = await getStaff();
  if (!staff?.brand || !(can(staff.brand.role, 'finance') || can(staff.brand.role, 'operate'))) return new Response('Unauthorized', { status: 401 });
  const sp = new URL(req.url).searchParams;
  const range = zonedDayRange(sp.get('from'), sp.get('to'), staff.brand.timezone);
  const to = range.to ?? new Date();
  const from = range.from ?? new Date(to.getTime() - 365 * 86400000);
  const rows = (await asUser(staff.userId, (tx) => codExportRows(tx, staff.brand!.id, from, to))).filter((r) => !sp.get('status') || r.status === sp.get('status'));
  if (sp.get('format') === 'json') return Response.json({ brand: staff.brand.slug, currency: staff.brand.currency, generated_at: new Date().toISOString(), rows });
  const cols = ['order_number', 'tracking_number', 'courier', 'current_status', 'expected_amount', 'courier_charges', 'deductions', 'settled_amount', 'outstanding_amount', 'discrepancy_amount', 'settlement_reference', 'expected_settlement_date', 'settled_on', 'status'];
  return new Response(toCsv(cols, rows.map((r) => cols.map((c) => { const v = (r as Record<string, unknown>)[c]; return v instanceof Date ? v.toISOString().slice(0, 10) : (v as string | number | null); }))),
    { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="cod-${staff.brand.slug}-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
}

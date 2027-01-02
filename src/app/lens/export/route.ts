import { NextResponse, type NextRequest } from 'next/server';
import { audit } from '@/core/audit';
import { lensAction } from '@/modules/lens/access';
import { periodFrom } from '@/modules/growth/page-data';
import { requireLens } from '@/modules/lens/context';
import { ownReport } from '@/modules/lens/own-report';
import { competitorAds, filterAds } from '@/modules/lens/queries';
import { flat, metric, METRICS, type MetricKey } from '@/modules/lens/metrics';
import { nice, TIER_LABEL } from '@/modules/lens/rules';

/** Quotes every cell and defuses values a spreadsheet would run as a formula. */
const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return `"${(typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
/** CSV of the report on screen (same filters). Your own results need the finance capability; every export is audited. */
export async function GET(req: NextRequest) {
  const st = await requireLens(), q = req.nextUrl.searchParams, sp = flat(Object.fromEntries([...q.keys()].map((k) => [k, q.getAll(k)]))), own = sp.kind === 'own';
  let rows: unknown[][];
  try {
    rows = await lensAction(st.userId, st.brand.id, own ? 'finance' : 'read', async (tx) => {
      await audit(tx, { brandId: st.brand.id, actorUserId: st.userId, action: 'lens.report.exported', details: { kind: own ? 'own' : 'competitors' } });
      if (own) {
        const keys = Object.keys(METRICS) as MetricKey[], rep = await ownReport(tx, st.brand.id, sp, periodFrom(sp, st.today), st.lens.min_impressions, { g: sp.g ? undefined : 'creative' });
        return [['Group', 'Ads', ...keys.map((k) => METRICS[k].label + (metric(k).kind === 'money' ? ` (${st.cur})` : ''))], ...rep.groups.map((g) => [g.label, g.ads.length, ...keys.map((k) => { const v = metric(k).get(g.totals, g.r); return v === null ? '' : metric(k).kind === 'money' ? (v / 100).toFixed(2) : metric(k).kind === 'num' ? Math.round(v) : v.toFixed(4); })])];
      }
      return [['Brand', 'Headline', 'Start of text', 'Format', 'Seconds', 'Creator', 'Test started', 'Stopped', 'Running', 'Days', 'Signal', 'Score', 'Product', 'Angle', 'Hook', 'Offer', 'Language', 'Landing page', 'Meta Ad Library'],
        ...filterAds(await competitorAds(tx, st.brand.id, st.lens.winner_days), sp).map((a) => [a.competitor, a.headline, a.excerpt, a.format, a.duration_s, a.creator, a.launched_on, a.paused_on, a.status === 'active' ? 'yes' : 'no', a.days, TIER_LABEL[a.tier], a.score, a.product, nice(a.angle), nice(a.hook), nice(a.offer), nice(a.language), a.landing_url, `https://www.facebook.com/ads/library/?id=${a.external_id}`])];
    });
  } catch (e) { return new NextResponse((e as Error).message, { status: 403 }); }
  return new NextResponse('\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="madvert-analytics-${own ? 'my-ads' : 'competitors'}-${st.today}.csv"` } });
}

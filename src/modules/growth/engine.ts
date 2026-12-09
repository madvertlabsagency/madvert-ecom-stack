/**
 * Madvert Growth read models: command center, campaign intelligence, creative intelligence, fatigue, break-even,
 * scaling readiness, growth health. Everything is computed here from source records with the pure functions in
 * metrics.ts; AI only ever explains these results.
 */
import type { Tx } from '@/core/db';
import { formatMinor } from '@/modules/profit/money';
import { replenishmentPlan, type PlanRow } from '@/modules/supply/insight';
import { costModel, expectedDeliveryRate, loadOrders } from './commerce';
import {
  addAd, adRatios, addDaysIso, attributionOverlap, breakEvenCpa, breakEvenRoas, classifyCampaign, comparisonWindows, daysBetween, detectFatigue, efficiency,
  emptyAd, healthScore, pctChange, safeDiv, summarizeOrders, clamp, DEFAULT_FATIGUE, DEFAULT_HEALTH_WEIGHTS, type AdTotals, type CampaignClass, type CostModel,
  type HealthComponent, type OrderFact, type UnitInputs, type FatigueRules, scalingReadiness, simulate, type SimInputs,
} from './metrics';

export interface Range { from: string; to: string }
const N = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

// ---------------------------------------------------------------------------
// Advertising data
// ---------------------------------------------------------------------------
export interface CampaignRow { id: string; name: string; channel: string; campaign_type: string | null; objective: string | null; status: string | null; product_sku: string | null; market: string | null;
  account_name: string; account_currency: string; account_status: string; daily_budget_minor: number | null; started_on: string | null; ad_account_id: string; optimization_event: string | null; attribution_setting: string | null }
export async function campaigns(tx: Tx, brandId: string): Promise<CampaignRow[]> {
  const r = await tx`select c.id, c.name, c.channel, c.campaign_type, c.objective, c.status, c.product_sku, c.market, a.name as account_name, a.currency as account_currency, a.status as account_status,
      c.daily_budget_minor::bigint as daily_budget_minor, c.started_on::text, c.ad_account_id, c.optimization_event, c.attribution_setting
    from growth.campaigns c join growth.ad_accounts a on a.id = c.ad_account_id where c.brand_id = ${brandId} order by c.name`;
  return r.map((x) => ({ ...(x as unknown as CampaignRow), daily_budget_minor: x.daily_budget_minor === null ? null : Number(x.daily_budget_minor) }));
}

const adFromRow = (r: Record<string, unknown>): Partial<AdTotals> => ({ spend: N(r.spend), impressions: N(r.impressions), reach: r.reach === null ? null : N(r.reach), clicks: N(r.clicks), linkClicks: N(r.link_clicks),
  lpv: N(r.lpv), atc: N(r.atc), ic: N(r.ic), purchases: N(r.purchases), purchaseValue: N(r.value), videoPlays: N(r.plays), videoP25: N(r.p25), videoP100: N(r.p100) });

/** Campaign-level daily insights in the brand currency. */
export async function campaignDays(tx: Tx, brandId: string, r: Range) {
  return tx`select campaign_id, day::text, spend_brand_minor::bigint as spend, impressions, reach, clicks, link_clicks, landing_page_views as lpv, add_to_cart as atc, initiate_checkout as ic,
      purchases::float8 as purchases, purchase_value_brand_minor::bigint as value, video_plays as plays, video_p25 as p25, video_p100 as p100, source, synced_at
    from growth.insights_daily where brand_id = ${brandId} and level = 'campaign' and day between ${r.from} and ${r.to}`;
}

export async function adTotalsByCampaign(tx: Tx, brandId: string, r: Range) {
  const rows = await campaignDays(tx, brandId, r);
  const m = new Map<string, AdTotals>();
  for (const x of rows) m.set(x.campaign_id as string, addAd(m.get(x.campaign_id as string) ?? emptyAd(), adFromRow(x)));
  return m;
}
export const sumAds = (m: Map<string, AdTotals>, filter?: (id: string) => boolean) => [...m.entries()].filter(([k]) => !filter || filter(k)).reduce((a, [, v]) => addAd(a, v), emptyAd());

// ---------------------------------------------------------------------------
// Other marketing spend, operating expenses and cash from Profit (never double counted with platform spend)
// ---------------------------------------------------------------------------
const AD_PLATFORM_CATEGORIES = ['meta_ads', 'google_ads', 'tiktok_ads'];
const OTHER_MARKETING = ['influencers', 'product_gifting', 'affiliate', 'photography', 'videography', 'creative', 'email_marketing', 'sms_whatsapp', 'agency_fees'];
export async function profitFigures(tx: Tx, brandId: string, r: Range) {
  const [fin] = await tx`select 1 as ok from profit.brand_settings where brand_id = ${brandId}`;
  if (!fin) return { connected: false, otherMarketing: 0, adInvoices: 0, opex: 0, opexKnown: false, money: null as number | null, codReceivable: null as number | null };
  const [m] = await tx`
    select coalesce(sum(case when c.key = any(${OTHER_MARKETING}) then l.debit_minor - l.credit_minor end), 0)::bigint as other,
           coalesce(sum(case when c.key = any(${AD_PLATFORM_CATEGORIES}) then l.debit_minor - l.credit_minor end), 0)::bigint as ads,
           coalesce(sum(case when a.report_group = 'operating_expense' and coalesce(c.key, '') <> 'advertising_tax' then l.debit_minor - l.credit_minor end), 0)::bigint as opex,
           count(*) filter (where a.report_group = 'operating_expense')::int as opex_lines
      from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id join profit.accounts a on a.id = l.account_id
      left join profit.categories c on c.id = l.category_id
     where e.brand_id = ${brandId} and e.entry_date between ${r.from} and ${r.to} and a.type = 'expense'`;
  const [bal] = await tx`
    select coalesce(sum(case when a.report_group = 'money' then l.debit_minor - l.credit_minor end), 0)::bigint as money,
           coalesce(sum(case when a.system_key = 'cod_receivable' then l.debit_minor - l.credit_minor end), 0)::bigint as cod,
           count(*)::int as n
      from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id join profit.accounts a on a.id = l.account_id
     where e.brand_id = ${brandId} and e.entry_date <= ${r.to}`;
  return { connected: true, otherMarketing: N(m!.other), adInvoices: N(m!.ads), opex: N(m!.opex), opexKnown: N(m!.opex_lines) > 0,
    money: N(bal!.n) > 0 ? N(bal!.money) : null, codReceivable: N(bal!.n) > 0 ? N(bal!.cod) : null };
}

async function settingsOf(tx: Tx, brandId: string) {
  const [s] = await tx`select * from growth.settings where brand_id = ${brandId}`;
  return s ?? {};
}

// ---------------------------------------------------------------------------
// Break-even from the brand's own recent orders
// ---------------------------------------------------------------------------
export function unitInputsFrom(orders: OrderFact[], cm: CostModel & { packaging: number; courier: number; rto: number }): UnitInputs | null {
  const shipped = orders.filter((o) => o.status !== 'cancelled');
  if (shipped.length < 10) return null;
  const withCost = shipped.filter((o) => o.cogsMinor !== null);
  const resolved = shipped.filter((o) => o.status === 'delivered' || o.status === 'rto');
  const avg = (f: (o: OrderFact) => number, xs: OrderFact[]) => (xs.length ? xs.reduce((s, o) => s + f(o), 0) / xs.length : 0);
  return {
    aovMinor: avg((o) => o.netMinor, shipped), shippingChargedMinor: avg((o) => o.shippingChargedMinor, shipped),
    cogsMinor: withCost.length ? avg((o) => o.cogsMinor!, withCost) : 0, packagingMinor: cm.packaging,
    courierMinor: avg((o) => o.courierMinor, shipped) || cm.courier, rtoCostMinor: avg((o) => o.rtoCostMinor, resolved.filter((o) => o.status === 'rto')) || cm.rto,
    cancelRate: orders.length ? (orders.length - shipped.length) / orders.length : 0,
    rtoRate: resolved.length ? resolved.filter((o) => o.status === 'rto').length / resolved.length : 0.2,
    codShare: avg((o) => (o.isCod ? 1 : 0), shipped),
  };
}

export async function breakEvenBySku(tx: Tx, brandId: string, today: string) {
  const cm = await costModel(tx, brandId);
  const orders = await loadOrders(tx, brandId, addDaysIso(today, -90), today);
  const skus = [...new Set(orders.map((o) => o.productSku))];
  const out = new Map<string, { inputs: UnitInputs; beCpa: number | null; beRoas: number | null; costMissing: boolean }>();
  const all = unitInputsFrom(orders, cm);
  if (all) out.set('*', { inputs: all, beCpa: breakEvenCpa(all, cm), beRoas: breakEvenRoas(all, cm), costMissing: orders.some((o) => o.cogsMinor === null && o.status !== 'cancelled') });
  for (const s of skus) {
    const os = orders.filter((o) => o.productSku === s);
    const u = unitInputsFrom(os, cm);
    if (u) out.set(s, { inputs: u, beCpa: breakEvenCpa(u, cm), beRoas: breakEvenRoas(u, cm), costMissing: os.some((o) => o.cogsMinor === null && o.status !== 'cancelled') });
  }
  return { cm, map: out };
}

// ---------------------------------------------------------------------------
// Stock link to Supply (read-only)
// ---------------------------------------------------------------------------
export async function stockBySku(tx: Tx, brandId: string, today: string): Promise<Map<string, PlanRow>> {
  const [s] = await tx`select 1 from supply.settings where brand_id = ${brandId}`;
  if (!s) return new Map();
  const plan = await replenishmentPlan(tx, brandId, today);
  return new Map(plan.filter((p) => ['finished_good', 'bundle'].includes(p.item.kind)).map((p) => [p.item.sku.toUpperCase(), p]));
}

// ---------------------------------------------------------------------------
// Campaign intelligence
// ---------------------------------------------------------------------------
export interface CampaignIntel {
  c: CampaignRow; ad: AdTotals; ratios: ReturnType<typeof adRatios>; orders: ReturnType<typeof summarizeOrders>; eff: ReturnType<typeof efficiency>;
  attributedOrders: number; cpa: number | null; cpaDelivered: number | null; beCpa: number | null; beRoas: number | null; cls: CampaignClass; reasons: string[];
  recommendations: ReturnType<typeof classifyCampaign>['recommendations']; trends: { cpa: number | null; ctr: number | null; cpm: number | null; cvr: number | null; spend: number | null; roas: number | null };
  stock: { cover: number | null; status: string | null; nextArrival: string | null; leadDays: number | null } | null; days: number; estimated: boolean; costMissing: boolean;
}

export async function campaignIntelligence(tx: Tx, brandId: string, period: Range, today: string): Promise<CampaignIntel[]> {
  const s = await settingsOf(tx, brandId);
  const list = await campaigns(tx, brandId);
  const ad = await adTotalsByCampaign(tx, brandId, period);
  const w = comparisonWindows(today);
  const last7 = await adTotalsByCampaign(tx, brandId, w.last7);
  const prev7 = await adTotalsByCampaign(tx, brandId, w.prev7);
  const orders = await loadOrders(tx, brandId, addDaysIso(today, -120) < period.from ? addDaysIso(today, -120) : period.from, today);
  const inPeriod = orders.filter((o) => o.day >= period.from && o.day <= period.to);
  const rate = expectedDeliveryRate(orders.filter((o) => o.day <= addDaysIso(today, -14)));
  const { cm, map: be } = await breakEvenBySku(tx, brandId, today);
  const stock = await stockBySku(tx, brandId, today);
  const fat = await creativeFatigue(tx, brandId, today);
  const firstDay = new Map((await tx`select campaign_id, min(day)::text as d from growth.insights_daily where brand_id = ${brandId} and level = 'campaign' and spend_minor > 0 group by 1`).map((r) => [r.campaign_id as string, r.d as string]));
  const out: CampaignIntel[] = [];
  for (const c of list) {
    const a = ad.get(c.id) ?? emptyAd();
    const os = inPeriod.filter((o) => o.campaignId === c.id);
    const sum = summarizeOrders(os, cm, rate);
    const eff = efficiency({ spend: a.spend, adTaxBp: cm.adTaxBp, platformValue: a.purchaseValue, netRevenue: sum.netRevenue, deliveredRevenue: sum.deliveredRevenue, contribution: sum.contribution, collected: sum.collectedCash });
    const attributed = sum.placedOrders - sum.cancelledOrders;
    const cpa = attributed ? Math.round(a.spend / attributed) : null;
    const b = be.get(c.product_sku ?? '') ?? be.get('*');
    const r7 = adRatios(last7.get(c.id) ?? emptyAd()), p7 = adRatios(prev7.get(c.id) ?? emptyAd());
    const o7 = orders.filter((o) => o.campaignId === c.id && o.day >= w.last7.from && o.day <= w.last7.to && o.status !== 'cancelled').length;
    const op7 = orders.filter((o) => o.campaignId === c.id && o.day >= w.prev7.from && o.day <= w.prev7.to && o.status !== 'cancelled').length;
    const l7 = last7.get(c.id) ?? emptyAd(), pr7 = prev7.get(c.id) ?? emptyAd();
    // Week-on-week trends need enough orders in both weeks, otherwise small-number noise looks like a trend.
    const trendOk = o7 >= 5 && op7 >= 5;
    const cpa7 = trendOk ? l7.spend / o7 : null, cpaP7 = trendOk ? pr7.spend / op7 : null;
    const p = c.product_sku ? stock.get(c.product_sku.toUpperCase()) : undefined;
    const fc = fat.filter((f) => f.campaignIds.includes(c.id));
    const first = firstDay.get(c.id);
    const days = first ? Math.min(daysBetween(first < period.from ? period.from : first, period.to) + 1, daysBetween(period.from, period.to) + 1) : 0;
    const signals = {
      spend: a.spend, conversions: attributed, days, cpa, breakEvenCpa: b?.beCpa ?? null, contributionAfterAds: b?.costMissing && sum.costMissingOrders ? null : eff.contributionAfterAds,
      cpaTrend: pctChange(cpa7, cpaP7), ctrTrend: pctChange(r7.ctr, p7.ctr), cpmTrend: pctChange(r7.cpm, p7.cpm), cvrTrend: trendOk ? pctChange(l7.linkClicks ? o7 / l7.linkClicks : null, pr7.linkClicks ? op7 / pr7.linkClicks : null) : null,
      spendTrend: pctChange(l7.spend, pr7.spend), rtoRate: sum.rtoRate, stockCoverDays: p?.coverDays ?? null, leadDays: p?.leadDays ?? null,
      stockShort: p ? p.stockoutBeforeNextArrival || ['stockout', 'critical'].includes(p.status) : null,
      expectedShare: sum.expectedContributionShare, attributionRatio: safeDiv(a.purchases, attributed), fatiguedCreatives: fc.filter((f) => f.status === 'confirmed' || f.status === 'potential').length, activeCreatives: fc.length,
    };
    const k = classifyCampaign(signals, { minSpend: N(s.min_spend_minor), minConversions: N(s.min_conversions), minDays: N(s.min_days), targetCpa: s.target_cpa_minor === null ? null : N(s.target_cpa_minor) });
    out.push({ c, ad: a, ratios: adRatios(a), orders: sum, eff, attributedOrders: attributed, cpa, cpaDelivered: sum.deliveredOrders ? Math.round(a.spend / sum.deliveredOrders) : null,
      beCpa: b?.beCpa ?? null, beRoas: b?.beRoas ?? null, cls: k.cls, reasons: k.reasons, recommendations: k.recommendations,
      trends: { cpa: signals.cpaTrend, ctr: signals.ctrTrend, cpm: signals.cpmTrend, cvr: signals.cvrTrend, spend: signals.spendTrend, roas: pctChange(r7.roas, p7.roas) },
      stock: p ? { cover: p.coverDays, status: p.status, nextArrival: p.nextArrival?.date ?? null, leadDays: p.leadDays } : null, days, estimated: sum.expectedContributionShare > 0, costMissing: sum.costMissingOrders > 0 });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Command center
// ---------------------------------------------------------------------------
export async function periodSummary(tx: Tx, brandId: string, r: Range, ctx: { orders: OrderFact[]; rate: number; cm: CostModel }) {
  const ads = await adTotalsByCampaign(tx, brandId, r);
  const chan = new Map((await tx`select id, channel from growth.campaigns where brand_id = ${brandId}`).map((x) => [x.id as string, x.channel as string]));
  const total = sumAds(ads);
  const by = (ch: string) => sumAds(ads, (id) => chan.get(id) === ch);
  const os = ctx.orders.filter((o) => o.day >= r.from && o.day <= r.to);
  const sum = summarizeOrders(os, ctx.cm, ctx.rate);
  const pf = await profitFigures(tx, brandId, r);
  const eff = efficiency({ spend: total.spend, adTaxBp: ctx.cm.adTaxBp, platformValue: total.purchaseValue, netRevenue: sum.netRevenue, deliveredRevenue: sum.deliveredRevenue, contribution: sum.contribution, collected: sum.collectedCash });
  const s = await settingsOf(tx, brandId);
  const days = daysBetween(r.from, r.to) + 1;
  const opex = pf.opexKnown ? pf.opex : Math.round(N(s.monthly_opex_minor) * days / 30);
  const marketing = eff.spendWithTax + pf.otherMarketing;
  const contributionAfterMarketing = sum.contribution - marketing;
  const meta = by('meta'), google = by('google_ads');
  const nonCancelled = sum.placedOrders - sum.cancelledOrders;
  const customers = new Set(os.filter((o) => o.status !== 'cancelled').map((o) => o.customerKey));
  const repeatCustomers = new Set(os.filter((o) => o.status !== 'cancelled' && !o.isNewCustomer).map((o) => o.customerKey));
  return {
    range: r, adSpend: total.spend, adSpendWithTax: eff.spendWithTax, otherMarketing: pf.otherMarketing, marketingSpend: marketing,
    netRevenue: sum.netRevenue, deliveredRevenue: sum.deliveredRevenue, collectedCash: sum.collectedCash, platformRevenue: total.purchaseValue,
    grossProfit: sum.contribution, contributionAfterMarketing, operatingProfit: contributionAfterMarketing - opex, opexEstimated: !pf.opexKnown,
    adSpendPct: safeDiv(total.spend, sum.netRevenue), orders: nonCancelled, placedOrders: sum.placedOrders, deliveredOrders: sum.deliveredOrders, newCustomers: sum.newCustomers,
    returningOrders: sum.returningOrders, aov: sum.aov, cac: sum.newCustomers ? Math.round(total.spend / sum.newCustomers) : null,
    cpo: nonCancelled ? Math.round(total.spend / nonCancelled) : null, cpdo: sum.deliveredOrders ? Math.round(total.spend / sum.deliveredOrders) : null,
    metaRoas: safeDiv(meta.purchaseValue, meta.spend), googleRoas: safeDiv(google.purchaseValue, google.spend), mer: eff.mer, deliveredRoas: eff.deliveredRoas,
    rtoRate: sum.rtoRate, deliveryRate: sum.deliveryRate, repeatRate: safeDiv(repeatCustomers.size, customers.size),
    conversionRate: null as number | null, expectedShare: sum.expectedContributionShare, costMissingOrders: sum.costMissingOrders, profitConnected: pf.connected,
    adInvoicesBooked: pf.adInvoices, platformPurchases: total.purchases, impressions: total.impressions, linkClicks: total.linkClicks,
    channels: [...new Set(chan.values())].map((ch) => ({ channel: ch, spend: by(ch).spend, platformValue: by(ch).purchaseValue, platformPurchases: by(ch).purchases })),
  };
}
export type PeriodSummary = Awaited<ReturnType<typeof periodSummary>>;

export async function commandCenter(tx: Tx, brandId: string, period: Range, today: string) {
  const w = comparisonWindows(today);
  const earliest = [period.from, w.prevMonthToDate.from, w.prev7.from].sort()[0]!;
  const orders = await loadOrders(tx, brandId, addDaysIso(earliest, -60), today);
  const rate = expectedDeliveryRate(orders.filter((o) => o.day <= addDaysIso(today, -14)));
  const cm = await costModel(tx, brandId);
  const ctx = { orders, rate, cm };
  const [cur, yesterday, todayS, l7, p7, mtd, pmtd] = [
    await periodSummary(tx, brandId, period, ctx), await periodSummary(tx, brandId, w.yesterday, ctx), await periodSummary(tx, brandId, w.today, ctx),
    await periodSummary(tx, brandId, w.last7, ctx), await periodSummary(tx, brandId, w.prev7, ctx), await periodSummary(tx, brandId, w.month, ctx), await periodSummary(tx, brandId, w.prevMonthToDate, ctx)];
  // Funnel conversion rate (Shopify-style sessions -> orders) for the period, when a funnel source exists.
  const [f] = await tx`select sum(sessions)::bigint as sessions, sum(purchases)::bigint as purchases from growth.funnel_daily where brand_id = ${brandId} and dimension = 'all' and source in ('shopify', 'demo_shopify') and day between ${period.from} and ${period.to}`;
  cur.conversionRate = safeDiv(N(f?.purchases), N(f?.sessions));
  // Daily series.
  const days = await campaignDays(tx, brandId, period);
  const series = new Map<string, { day: string; spend: number; revenue: number; delivered: number; platform: number; contribution: number }>();
  for (let d = period.from; d <= period.to; d = addDaysIso(d, 1)) series.set(d, { day: d, spend: 0, revenue: 0, delivered: 0, platform: 0, contribution: 0 });
  for (const r of days) { const x = series.get(r.day as string); if (x) { x.spend += N(r.spend); x.platform += N(r.value); } }
  for (const o of orders) { const x = series.get(o.day); if (x && o.status !== 'cancelled') { x.revenue += o.netMinor; if (o.status === 'delivered') x.delivered += o.netMinor; } }
  // Sync freshness per source.
  const sync = await tx`select a.name, a.provider, a.status, a.last_synced_at, a.last_error from growth.ad_accounts a where a.brand_id = ${brandId} order by a.provider, a.name`;
  const funnelSync = await tx`select source, max(synced_at) as at from growth.funnel_daily where brand_id = ${brandId} group by 1`;
  const s = await settingsOf(tx, brandId);
  const targets = { cpa: s.target_cpa_minor === null ? null : N(s.target_cpa_minor), roas: s.target_roas_bp ? s.target_roas_bp / 10000 : null, mer: s.target_mer_bp ? s.target_mer_bp / 10000 : null,
    budget: s.monthly_ad_budget_minor === null ? null : N(s.monthly_ad_budget_minor), revenue: s.monthly_revenue_target_minor === null ? null : N(s.monthly_revenue_target_minor) };
  const { map: be } = await breakEvenBySku(tx, brandId, today);
  return { cur, compare: { today: todayS, yesterday, last7: l7, prev7: p7, mtd, pmtd }, series: [...series.values()], sync, funnelSync, targets, breakEven: be.get('*') ?? null, expectedDeliveryRate: rate };
}

// ---------------------------------------------------------------------------
// Creative intelligence and fatigue
// ---------------------------------------------------------------------------
export async function adDays(tx: Tx, brandId: string, r: Range) {
  return tx`select i.entity_id as ad_id, a.creative_id, a.campaign_id, i.day::text, i.spend_brand_minor::bigint as spend, i.impressions, i.reach, i.clicks, i.link_clicks,
      i.landing_page_views as lpv, i.add_to_cart as atc, i.initiate_checkout as ic, i.purchases::float8 as purchases, i.purchase_value_brand_minor::bigint as value, i.video_plays as plays, i.video_p25 as p25, i.video_p100 as p100
    from growth.insights_daily i join growth.ads a on a.id = i.entity_id where i.brand_id = ${brandId} and i.level = 'ad' and i.day between ${r.from} and ${r.to}`;
}

export interface CreativeRow { id: string; code: string; name: string; format: string; product_sku: string | null; duration_s: number | null; language: string; awareness_stage: string | null; hook: string | null; hook_type: string | null;
  angle: string | null; offer: string | null; cta: string | null; creator: string | null; production_cost_minor: number | null; approval_status: string; published_on: string | null; thumbnail_url: string | null; asset_url: string | null; tags: string[]; aspect_ratio: string | null; created_on: string | null }
export async function creativeList(tx: Tx, brandId: string, f: { q?: string; format?: string; product?: string; status?: string } = {}): Promise<CreativeRow[]> {
  const q = f.q ? `%${f.q.toLowerCase()}%` : null;
  const r = await tx`select c.id, c.code, c.name, c.format, c.product_sku, c.duration_s, c.language, c.awareness_stage, h.text as hook, h.hook_type, an.name as angle, c.offer, c.cta, c.creator,
      c.production_cost_minor::bigint as production_cost_minor, c.approval_status, c.published_on::text, c.thumbnail_url, c.asset_url, c.tags, c.aspect_ratio, c.created_on::text
    from growth.creatives c left join growth.hooks h on h.id = c.hook_id left join growth.angles an on an.id = c.angle_id
    where c.brand_id = ${brandId} and (${q}::text is null or lower(c.name || ' ' || coalesce(h.text, '') || ' ' || coalesce(an.name, '') || ' ' || array_to_string(c.tags, ' ')) like ${q})
      and (${f.format ?? null}::text is null or c.format = ${f.format ?? null}) and (${f.product ?? null}::text is null or c.product_sku = ${f.product ?? null})
      and (${f.status ?? null}::text is null or c.approval_status = ${f.status ?? null})
    order by c.code`;
  return r.map((x) => ({ ...(x as unknown as CreativeRow), production_cost_minor: x.production_cost_minor === null ? null : N(x.production_cost_minor) }));
}

export interface CreativePerf { creative: CreativeRow; ad: AdTotals; ratios: ReturnType<typeof adRatios>; orders: number; contribution: number | null; contributionAfterAds: number | null; adCount: number; campaignIds: string[] }
export async function creativePerformance(tx: Tx, brandId: string, r: Range): Promise<CreativePerf[]> {
  const list = await creativeList(tx, brandId);
  const rows = await adDays(tx, brandId, r);
  const ads = await tx`select creative_id, count(*)::int as n, array_agg(distinct campaign_id) as camps from growth.ads where brand_id = ${brandId} and creative_id is not null group by 1`;
  const adMeta = new Map(ads.map((a) => [a.creative_id as string, { n: a.n as number, camps: a.camps as string[] }]));
  const by = new Map<string, AdTotals>();
  for (const x of rows) if (x.creative_id) by.set(x.creative_id as string, addAd(by.get(x.creative_id as string) ?? emptyAd(), adFromRow(x)));
  const cm = await costModel(tx, brandId);
  const orders = await loadOrders(tx, brandId, r.from, r.to);
  const rate = expectedDeliveryRate(orders);
  const demo = orders.some((o) => o.creativeId);
  return list.map((c) => {
    const a = by.get(c.id) ?? emptyAd();
    const os = orders.filter((o) => o.creativeId === c.id);
    const sum = demo ? summarizeOrders(os, cm, rate) : null;
    const contribution = sum ? sum.contribution : null;
    return { creative: c, ad: a, ratios: adRatios(a), orders: sum ? sum.placedOrders - sum.cancelledOrders : 0, contribution,
      contributionAfterAds: contribution === null ? null : contribution - Math.round(a.spend * (1 + cm.adTaxBp / 10000)), adCount: adMeta.get(c.id)?.n ?? 0, campaignIds: adMeta.get(c.id)?.camps ?? [] };
  });
}

/** Groups creative performance by an attribute (hook, angle, format, creator, offer, duration bucket). */
export function groupCreatives(perf: CreativePerf[], key: (c: CreativeRow) => string | null) {
  const m = new Map<string, { key: string; creatives: number; ad: AdTotals; orders: number; contribution: number; contributionKnown: boolean }>();
  for (const p of perf) {
    if (!p.ad.spend) continue;
    const k = key(p.creative) ?? 'Not tagged';
    const g = m.get(k) ?? { key: k, creatives: 0, ad: emptyAd(), orders: 0, contribution: 0, contributionKnown: true };
    g.creatives++; g.ad = addAd(g.ad, p.ad); g.orders += p.orders;
    if (p.contributionAfterAds === null) g.contributionKnown = false; else g.contribution += p.contributionAfterAds;
    m.set(k, g);
  }
  return [...m.values()].map((g) => ({ ...g, ratios: adRatios(g.ad), cpa: g.orders ? Math.round(g.ad.spend / g.orders) : null })).sort((a, b) => b.ad.spend - a.ad.spend);
}
export const durationBucket = (c: CreativeRow) => (c.duration_s === null ? null : c.duration_s <= 15 ? '0-15 s' : c.duration_s <= 30 ? '16-30 s' : c.duration_s <= 60 ? '31-60 s' : 'Over 60 s');

export async function creativeFatigue(tx: Tx, brandId: string, today: string) {
  const [s] = await tx`select fatigue from growth.settings where brand_id = ${brandId}`;
  const rules: FatigueRules = { ...DEFAULT_FATIGUE, ...((s?.fatigue ?? {}) as Partial<FatigueRules>) };
  const recentR = { from: addDaysIso(today, -7), to: addDaysIso(today, -1) };
  const baseR = { from: addDaysIso(today, -21), to: addDaysIso(today, -8) };
  const rows = await adDays(tx, brandId, { from: baseR.from, to: recentR.to });
  const list = await creativeList(tx, brandId);
  const firstSeen = new Map((await tx`select a.creative_id, min(i.day)::text as d from growth.insights_daily i join growth.ads a on a.id = i.entity_id where i.brand_id = ${brandId} and i.level = 'ad' group by 1`).map((r) => [r.creative_id as string, r.d as string]));
  const out = [];
  for (const c of list) {
    const mine = rows.filter((r) => r.creative_id === c.id);
    if (!mine.length) continue;
    const win = (rr: Range) => {
      const xs = mine.filter((r) => (r.day as string) >= rr.from && (r.day as string) <= rr.to);
      // Baseline window is twice as long: scale to a 7-day equivalent so spend shifts compare like with like.
      const f = daysBetween(rr.from, rr.to) + 1 > 7 ? 7 / (daysBetween(rr.from, rr.to) + 1) : 1;
      return { impressions: xs.reduce((a, r) => a + N(r.impressions), 0) * f, reach: xs.reduce((a, r) => a + N(r.reach), 0) * f || null, linkClicks: xs.reduce((a, r) => a + N(r.link_clicks), 0) * f,
        purchases: xs.reduce((a, r) => a + N(r.purchases), 0) * f, spend: xs.reduce((a, r) => a + N(r.spend), 0) * f };
    };
    const base = win(baseR), recent = win(recentR);
    const d = detectFatigue(base, recent, rules);
    const age = firstSeen.get(c.id) ? daysBetween(firstSeen.get(c.id)!, today) : null;
    out.push({ creative: c, ...d, base, recent, ageDays: age, campaignIds: [...new Set(mine.map((r) => r.campaign_id as string))] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scaling readiness and simulator inputs
// ---------------------------------------------------------------------------
export async function readinessFor(tx: Tx, brandId: string, today: string, opts: { sku: string | null; scale: number }) {
  const s = await settingsOf(tx, brandId);
  const cm = await costModel(tx, brandId);
  const r = { from: addDaysIso(today, -30), to: today };
  const all = await loadOrders(tx, brandId, addDaysIso(today, -90), today);
  const sku = opts.sku?.toUpperCase() ?? null;
  const mine = all.filter((o) => !sku || o.productSku.toUpperCase() === sku);
  const recent = mine.filter((o) => o.day >= r.from);
  const rate = expectedDeliveryRate(all.filter((o) => o.day <= addDaysIso(today, -14)));
  const sum = summarizeOrders(recent, cm, rate);
  const camps = (await campaigns(tx, brandId)).filter((c) => !sku || c.product_sku?.toUpperCase() === sku);
  const ads = await adTotalsByCampaign(tx, brandId, r);
  const ad = sumAds(ads, (id) => camps.some((c) => c.id === id));
  // Paid-attributed orders only for CPA; all orders of the product for stock.
  const paid = recent.filter((o) => o.campaignId && camps.some((c) => c.id === o.campaignId));
  const paidSum = summarizeOrders(paid, cm, rate);
  const paidOrders = paidSum.placedOrders - paidSum.cancelledOrders;
  const cpa = paidOrders ? Math.round(ad.spend / paidOrders) : null;
  const u = unitInputsFrom(mine, cm);
  const beCpa = u ? breakEvenCpa(u, cm) : null;
  const contributionAfterAds = paidSum.contribution - Math.round(ad.spend * (1 + cm.adTaxBp / 10000));
  const stock = await stockBySku(tx, brandId, today);
  const st = sku ? stock.get(sku) ?? null : null;
  const dailyUnits = st ? st.daily * opts.scale : null;
  const incoming = st ? st.item.own_in_transit + st.item.supplier_in_transit + st.item.on_order + st.item.in_production : null;
  const pf = await profitFigures(tx, brandId, r);
  const outstandingCod = N((await tx`select coalesce(sum(outstanding_amount), 0)::float8 as v from track.cod_settlements where brand_id = ${brandId} and status in ('pending', 'partially_settled', 'overdue')`)[0]!.v) * 100;
  const dailySpend = ad.spend / 30;
  const newSpend = dailySpend * opts.scale;
  const sim = u && cpa ? simulate(simInputs(u, cm, s, { currentDailySpend: dailySpend, newDailySpend: newSpend, currentCpa: cpa, available: st?.item.available ?? 0, arrivals: arrivalsFrom(st, today), workingCapital: pf.money ?? 0, horizonDays: 30 }), 'base') : null;
  const [cr] = await tx`select count(*)::int as n from growth.creatives where brand_id = ${brandId} and published_on >= ${addDaysIso(today, -14)} and (${sku}::text is null or upper(product_sku) = ${sku})`;
  const [acc] = await tx`select count(*) filter (where status in ('connected', 'demo'))::int as ok, count(*)::int as n from growth.ad_accounts where brand_id = ${brandId}`;
  const reliability: 'high' | 'medium' | 'low' = sum.costMissingOrders > 0 || !N(acc!.ok) ? 'low' : sum.expectedContributionShare > 0.3 ? 'medium' : 'high';
  const res = scalingReadiness({
    conversions: paidOrders, dataDays: Math.min(30, mine.length ? daysBetween(mine.map((o) => o.day).sort()[0]!, today) : 0), minConversions: N(s.min_conversions),
    contributionAfterAds: sum.costMissingOrders ? null : contributionAfterAds, contributionMargin: safeDiv(paidSum.contribution - ad.spend, paidSum.netRevenue), cpa, breakEvenCpa: beCpa,
    available: st ? st.item.available : null, dailyUnitsAtScale: dailyUnits, nextArrivalDays: st?.nextArrival ? daysBetween(today, st.nextArrival.date) : null, incoming, leadDays: st?.leadDays ?? null, productionCapacityPerDay: null,
    workingCapital: pf.money, cashNeedAtScale: sim?.cashNeed ?? null, outstandingCod: outstandingCod || pf.codReceivable, deliveryRate: sum.deliveryRate, rtoRate: sum.rtoRate,
    newCreativesLast14: N(cr!.n), dataReliability: reliability,
  }, (m) => formatMinor(Math.round(m), String(s.currency ?? 'PKR').trim()));
  return { ...res, sku, scale: opts.scale, cpa, beCpa, paidOrders, spend30: ad.spend, contributionAfterAds, stock: st, sim, workingCapital: pf.money, outstandingCod, rtoRate: sum.rtoRate, deliveryRate: sum.deliveryRate, unit: u };
}

export function arrivalsFrom(st: PlanRow | null | undefined, today: string) {
  return (st?.arrivals ?? []).map((a) => ({ day: Math.max(1, daysBetween(today, a.date)), qty: a.qty }));
}
export function simInputs(u: UnitInputs, cm: CostModel, s: Record<string, unknown>, x: { currentDailySpend: number; newDailySpend: number; currentCpa: number; available: number; arrivals: { day: number; qty: number }[]; workingCapital: number; horizonDays: number }): SimInputs {
  return { ...x, aovMinor: u.aovMinor, units: 1, cogsPerUnit: u.cogsMinor, packagingMinor: u.packagingMinor, courierMinor: u.courierMinor, rtoCostMinor: u.rtoCostMinor, rtoRate: u.rtoRate, cancelRate: u.cancelRate,
    damageRateBp: cm.damageRateBp, adTaxBp: cm.adTaxBp, paymentFeeBp: cm.paymentFeeBp, codFeeBp: cm.codFeeBp, codShare: u.codShare, dailyOpex: Math.round(N(s.monthly_opex_minor) / 30), codLagDays: 10 };
}

// ---------------------------------------------------------------------------
// Growth health score
// ---------------------------------------------------------------------------
export async function growthHealth(tx: Tx, brandId: string, today: string) {
  const s = await settingsOf(tx, brandId);
  const weights = { ...DEFAULT_HEALTH_WEIGHTS, ...((s.health_weights ?? {}) as Record<string, number>) };
  const cm = await costModel(tx, brandId);
  const orders = await loadOrders(tx, brandId, addDaysIso(today, -120), today);
  const rate = expectedDeliveryRate(orders.filter((o) => o.day <= addDaysIso(today, -14)));
  const r30 = { from: addDaysIso(today, -29), to: today }, rPrev = { from: addDaysIso(today, -89), to: addDaysIso(today, -30) };
  const cur = await periodSummary(tx, brandId, r30, { orders, rate, cm });
  const base = await periodSummary(tx, brandId, rPrev, { orders, rate, cm });
  const { map: be } = await breakEvenBySku(tx, brandId, today);
  const beAll = be.get('*');
  const [tests] = await tx`select count(*)::int as n from growth.experiments where brand_id = ${brandId} and coalesce(start_on, created_at::date) >= ${r30.from}`;
  const perf = await creativePerformance(tx, brandId, r30);
  const spendTotal = perf.reduce((a, p) => a + p.ad.spend, 0);
  const goodSpend = perf.filter((p) => p.orders && beAll?.beCpa && p.ad.spend / p.orders <= beAll.beCpa).reduce((a, p) => a + p.ad.spend, 0);
  const [funnelNow] = await tx`select sum(sessions)::float8 as s, sum(purchases)::float8 as p from growth.funnel_daily where brand_id = ${brandId} and dimension = 'all' and source in ('shopify', 'demo_shopify') and day between ${r30.from} and ${r30.to}`;
  const [funnelBase] = await tx`select sum(sessions)::float8 as s, sum(purchases)::float8 as p from growth.funnel_daily where brand_id = ${brandId} and dimension = 'all' and source in ('shopify', 'demo_shopify') and day between ${rPrev.from} and ${rPrev.to}`;
  const cvrNow = safeDiv(N(funnelNow?.p), N(funnelNow?.s)), cvrBase = safeDiv(N(funnelBase?.p), N(funnelBase?.s));
  const [seo] = await tx`select sum(case when day >= ${r30.from} then clicks end)::float8 as now, sum(case when day < ${r30.from} then clicks end)::float8 / 2 as before from growth.seo_daily where brand_id = ${brandId} and query = '' and page = '' and day between ${rPrev.from} and ${r30.to}`;
  const maxShare = cur.channels.length && cur.adSpend ? Math.max(...cur.channels.map((c) => c.spend)) / cur.adSpend : null;
  const ov = attributionOverlap(cur.orders, cur.channels.map((c) => ({ source: c.channel, purchases: c.platformPurchases })));
  const stock = await stockBySku(tx, brandId, today);
  const stockRisk = [...stock.values()].filter((p) => ['stockout', 'critical'].includes(p.status)).length;
  const [acc] = await tx`select count(*) filter (where status in ('connected', 'demo', 'csv'))::int as ok, count(*)::int as n from growth.ad_accounts where brand_id = ${brandId}`;
  const sources = [N(acc!.ok) > 0, cur.profitConnected, stock.size > 0, cvrNow !== null];
  const cpaRatio = cur.cpo && beAll?.beCpa ? cur.cpo / beAll.beCpa : null;
  const margin = safeDiv(cur.contributionAfterMarketing, cur.netRevenue);
  const C: HealthComponent[] = [
    { key: 'profitability', label: 'Profitability', weight: weights.profitability!, score: margin === null ? null : clamp(50 + margin * 250), detail: margin === null ? 'No revenue in the last 30 days.' : `Contribution after marketing is ${Math.round(margin * 100)}% of net revenue.` },
    { key: 'acquisition', label: 'Acquisition efficiency', weight: weights.acquisition!, score: cpaRatio === null ? null : clamp(100 - (cpaRatio - 0.5) * 120), detail: cpaRatio === null ? 'Needs spend and break-even CPA.' : `Cost per order is ${Math.round(cpaRatio * 100)}% of break-even CPA.` },
    { key: 'testing', label: 'Creative testing consistency', weight: weights.testing!, score: clamp(N(tests!.n) * 25), detail: `${tests!.n} tests started in 30 days (target 4).` },
    { key: 'creative', label: 'Creative performance', weight: weights.creative!, score: spendTotal ? clamp((goodSpend / spendTotal) * 100) : null, detail: spendTotal ? `${Math.round((goodSpend / spendTotal) * 100)}% of creative spend is on creatives below break-even CPA.` : 'No creative-level data.' },
    { key: 'conversion', label: 'Conversion rate', weight: weights.conversion!, score: cvrNow === null || cvrBase === null ? null : clamp(70 + (cvrNow / cvrBase - 1) * 200), detail: cvrNow === null ? 'No funnel data.' : `Store conversion ${(cvrNow * 100).toFixed(2)}% vs ${cvrBase === null ? 'n/a' : (cvrBase * 100).toFixed(2) + '%'} in the previous 60 days.` },
    { key: 'retention', label: 'Customer retention', weight: weights.retention!, score: cur.repeatRate === null ? null : clamp(cur.repeatRate * 400), detail: cur.repeatRate === null ? 'No orders.' : `${Math.round(cur.repeatRate * 100)}% of customers ordered again.` },
    { key: 'diversification', label: 'Advertising diversification', weight: weights.diversification!, score: maxShare === null ? null : clamp((1 - maxShare) * 200), detail: maxShare === null ? 'No ad spend.' : `Largest channel takes ${Math.round(maxShare * 100)}% of spend.` },
    { key: 'organic', label: 'Organic growth', weight: weights.organic!, score: seo?.now && seo?.before ? clamp(70 + (N(seo.now) / N(seo.before) - 1) * 200) : null, detail: seo?.now ? `Organic clicks ${N(seo.now)} vs ${Math.round(N(seo.before))} per 30 days before.` : 'No Search Console data.' },
    { key: 'attribution', label: 'Attribution reliability', weight: weights.attribution!, score: ov.ratio === null ? null : clamp(100 - Math.abs(ov.ratio - 1) * 100), detail: ov.ratio === null ? 'No orders.' : `Platforms claim ${ov.claimed.toFixed(0)} purchases for ${ov.storeOrders} store orders.` },
    { key: 'inventory', label: 'Inventory readiness', weight: weights.inventory!, score: stock.size ? clamp(100 - stockRisk * 35) : null, detail: stock.size ? `${stockRisk} product(s) at stockout or critical risk.` : 'Supply not set up for this brand.' },
    { key: 'cash', label: 'Working capital', weight: weights.cash!, score: null, detail: 'See scaling readiness for a cash check at a chosen budget.' },
    { key: 'delivery', label: 'Delivery performance', weight: weights.delivery!, score: cur.deliveryRate === null ? null : clamp((cur.deliveryRate - 0.5) * 250), detail: cur.deliveryRate === null ? 'No resolved deliveries.' : `${Math.round(cur.deliveryRate * 100)}% delivered, ${Math.round((cur.rtoRate ?? 0) * 100)}% returned.` },
    { key: 'completeness', label: 'Data completeness', weight: weights.completeness!, score: (sources.filter(Boolean).length / sources.length) * 100, detail: `${sources.filter(Boolean).length} of ${sources.length} sources available (ads, finance, stock, funnel).` },
  ];
  return { ...healthScore(C), components: C, base, cur };
}

export const CLASS_LABEL: Record<CampaignClass, string> = { healthy: 'Healthy', scaling_opportunity: 'Potential scaling opportunity', needs_optimization: 'Needs optimization', unprofitable: 'Unprofitable', insufficient_data: 'Insufficient data', at_risk: 'At risk' };

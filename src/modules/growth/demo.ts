/**
 * Madvert Growth demo workspace for Earthly Elementals. EVERYTHING here is fictional sample data: campaigns, spend,
 * orders, creatives, creators, competitors, research themes, experiments and results. It lives only in a brand flagged
 * is_demo (growth.demo_orders refuses other brands), is never synchronised to Meta, Google, Shopify or real books, and can
 * be reset. Orders are derived from the Supply demo's own daily sales so stock, demand and marketing agree.
 *
 * Scenarios built in (see docs/marketing/PROJECT_STATUS.md for the walkthrough):
 *  - Wellness Product Bundles: platform ROAS looks strong, but deep discounts and over-attribution make it lose money.
 *  - Shilajit Gummies UGC: efficient and profitable, but gummies stock cannot support doubling spend.
 *  - Shilajit Resin Acquisition: its lead creative is fatiguing (CTR down, frequency and CPA up in the last 10 days).
 *  - Moringa Product Launch: CPA looks fine, but a 40 % RTO rate turns it unprofitable.
 *  - Email retention flows add contribution with no ad cost.
 *  - Shilajit UAE Test: four days old, too little data for a recommendation (AED account, multi-currency).
 */
import type { Tx } from '@/core/db';
import { addDaysIso, daysBetween } from './metrics';
import type { Ctx } from './access';

export const DEMO_NOTICE = 'Demo workspace: every campaign, order, creative, creator, competitor and result here is fictional sample data. Nothing is sent to Meta, Google, Shopify or your real books.';

function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }

const PRICES: Record<string, { gross: number; discountPct: number; name: string; cost: Record<string, number> }> = {
  'FG-SHJ-030': { gross: 399900, discountPct: 0, name: 'Shilajit Resin (illustrative 30 g jar)', cost: { raw_material: 45000, processing: 7500, packaging: 15000 } },
  'FG-GUM-001': { gross: 299900, discountPct: 0, name: 'Shilajit Gummies (illustrative one-bottle SKU)', cost: { other: 39000, packaging: 6000 } },
  'FG-MOR-100': { gross: 129900, discountPct: 0, name: 'Moringa Powder (illustrative 100 g pouch)', cost: { raw_material: 18000, packaging: 6500 } },
  'BN-SHJ-GUM': { gross: 699800, discountPct: 30, name: 'Shilajit Resin and Gummies Bundle', cost: { other: 112500 } },
};
const RTO: Record<string, number> = { 'FG-SHJ-030': 0.15, 'FG-GUM-001': 0.12, 'FG-MOR-100': 0.4, 'BN-SHJ-GUM': 0.2 };
const CANCEL: Record<string, number> = { 'FG-SHJ-030': 0.05, 'FG-GUM-001': 0.05, 'FG-MOR-100': 0.08, 'BN-SHJ-GUM': 0.06 };

type CKey = 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7';
const CAMPAIGNS: { key: CKey; name: string; account: 'PK' | 'AE' | 'G'; sku: string | null; start: number; cpa: number; overclaim: number; budget: number; objective: string; type?: string; market: string }[] = [
  { key: 'C1', name: 'Shilajit Resin Acquisition', account: 'PK', sku: 'FG-SHJ-030', start: -120, cpa: 130000, overclaim: 1.25, budget: 900000, objective: 'OUTCOME_SALES', market: 'PK' },
  { key: 'C2', name: 'Shilajit Gummies UGC', account: 'PK', sku: 'FG-GUM-001', start: -120, cpa: 95000, overclaim: 1.2, budget: 300000, objective: 'OUTCOME_SALES', market: 'PK' },
  { key: 'C3', name: 'Moringa Product Launch', account: 'PK', sku: 'FG-MOR-100', start: -45, cpa: 40000, overclaim: 1.3, budget: 100000, objective: 'OUTCOME_SALES', market: 'PK' },
  { key: 'C4', name: 'Wellness Product Bundles', account: 'PK', sku: 'BN-SHJ-GUM', start: -120, cpa: 375000, overclaim: 1.6, budget: 350000, objective: 'OUTCOME_SALES', market: 'PK' },
  { key: 'C5', name: 'Website Retargeting', account: 'PK', sku: null, start: -120, cpa: 120000, overclaim: 2.2, budget: 150000, objective: 'OUTCOME_SALES', market: 'PK' },
  { key: 'C6', name: 'Shilajit UAE Test', account: 'AE', sku: 'FG-SHJ-030', start: -4, cpa: 0, overclaim: 1, budget: 6000, objective: 'OUTCOME_SALES', market: 'AE' },
  { key: 'C7', name: 'Brand Search — Earthly Elementals', account: 'G', sku: null, start: -120, cpa: 90000, overclaim: 1.1, budget: 100000, objective: 'SEARCH', type: 'search', market: 'PK' },
];
// Channel weights per product (share of that product's orders). 'C3' only while the launch runs.
const WEIGHTS: Record<string, [string, number][]> = {
  'FG-SHJ-030': [['C1', 0.55], ['C5', 0.06], ['C7', 0.1], ['email', 0.08], ['organic_search', 0.1], ['direct', 0.11]],
  'FG-GUM-001': [['C2', 0.65], ['C5', 0.05], ['email', 0.08], ['organic_social', 0.1], ['direct', 0.12]],
  'FG-MOR-100': [['C3', 0.65], ['email', 0.05], ['organic_search', 0.2], ['direct', 0.1]],
  'BN-SHJ-GUM': [['C4', 0.75], ['C5', 0.05], ['email', 0.1], ['direct', 0.1]],
};

// Creatives: code, name, format, sku, duration, hook, hook type, angle, awareness, offer, cta, creator, cost, status, language, campaign, ad weight, ctr, cpm, hook rate
type CR = [string, string, string, string | null, number | null, string, string, string, string, string | null, string, string, number, string, string, CKey | null, number, number, number, number];
const CREATIVES: CR[] = [
  ['CR-0001', 'Chitral origin story', 'video', 'FG-SHJ-030', 28, 'Where our Shilajit comes from: 4,000 m up in Chitral', 'origin', 'Origin and sourcing transparency', 'problem_aware', null, 'Shop now', 'Founder', 4500000, 'approved', 'en', 'C1', 0.5, 0.019, 32000, 0.34],
  ['CR-0002', 'Purity check demonstration', 'demo_video', 'FG-SHJ-030', 22, 'How to check what you are buying in 10 seconds', 'demonstration', 'Authenticity proof', 'solution_aware', null, 'Learn more', 'In-house team', 2500000, 'approved', 'en', 'C1', 0.25, 0.016, 30000, 0.31],
  ['CR-0003', 'Morning ritual static', 'static', 'FG-SHJ-030', null, 'A 30-second morning ritual', 'lifestyle', 'Daily ritual', 'product_aware', null, 'Shop now', 'In-house team', 800000, 'approved', 'en', 'C1', 0.1, 0.011, 28000, 0],
  ['CR-0004', 'Unboxing UGC (Creator A)', 'ugc_video', 'FG-SHJ-030', 35, 'Unboxing the jar everyone asks me about', 'unboxing', 'Premium packaging', 'product_aware', null, 'Shop now', 'Creator A (demo)', 3000000, 'approved', 'en', 'C1', 0.15, 0.014, 31000, 0.28],
  ['CR-0005', 'Gummies for resin-haters (Creator B)', 'ugc_video', 'FG-GUM-001', 18, 'Do not like the taste of resin? Try this', 'pain_point', 'Taste and convenience', 'solution_aware', null, 'Shop now', 'Creator B (demo)', 2500000, 'approved', 'en', 'C2', 0.5, 0.021, 29000, 0.41],
  ['CR-0006', 'What is in my bag (Creator C)', 'ugc_video', 'FG-GUM-001', 34, 'What is in my work bag this week', 'curiosity', 'On-the-go routine', 'unaware', null, 'Shop now', 'Creator C (demo)', 2200000, 'approved', 'roman_ur', 'C2', 0.3, 0.017, 27000, 0.33],
  ['CR-0007', 'Gummies vs resin carousel', 'carousel', 'FG-GUM-001', null, 'Gummies or resin: which fits your routine?', 'comparison', 'Taste and convenience', 'product_aware', null, 'Shop now', 'In-house team', 900000, 'approved', 'en', 'C2', 0.15, 0.012, 26000, 0],
  ['CR-0008', 'Three Moringa breakfast ideas', 'educational', 'FG-MOR-100', 25, '3 ways to add Moringa to breakfast', 'education', 'Everyday nutrition habit', 'unaware', 'Launch price', 'Shop now', 'In-house team', 1800000, 'approved', 'en', 'C3', 0.6, 0.02, 24000, 0.38],
  ['CR-0009', 'Heritage kitchen static', 'static', 'FG-MOR-100', null, 'The green powder from our grandmothers’ kitchens', 'nostalgia', 'Heritage', 'problem_aware', 'Launch price', 'Shop now', 'In-house team', 600000, 'approved', 'ur', 'C3', 0.25, 0.013, 23000, 0],
  ['CR-0010', 'Moringa lifestyle photo', 'lifestyle', 'FG-MOR-100', null, 'Green mornings', 'lifestyle', 'Everyday nutrition habit', 'product_aware', 'Launch price', 'Shop now', 'Photographer (demo)', 1200000, 'approved', 'en', 'C3', 0.15, 0.009, 22000, 0],
  ['CR-0011', 'Bundle and save carousel', 'carousel', 'BN-SHJ-GUM', null, 'Resin + gummies: 30% off together', 'offer', 'Value bundle', 'most_aware', '30% off bundle', 'Shop now', 'In-house team', 700000, 'approved', 'en', 'C4', 0.7, 0.018, 34000, 0],
  ['CR-0012', 'Gift box unboxing', 'video', 'BN-SHJ-GUM', 20, 'The gift box for someone who has everything', 'gifting', 'Gifting', 'product_aware', '30% off bundle', 'Shop now', 'In-house team', 1500000, 'approved', 'en', 'C4', 0.3, 0.013, 33000, 0.27],
  ['CR-0013', 'Review highlights (consented reviews only)', 'testimonial', null, null, 'What customers say after their first jar', 'social_proof', 'Social proof', 'most_aware', null, 'Shop now', 'In-house team', 500000, 'approved', 'en', 'C5', 0.6, 0.024, 45000, 0],
  ['CR-0014', 'Catalogue product photos', 'photo', null, null, 'Still thinking about it?', 'reminder', 'Reminder', 'most_aware', null, 'Shop now', 'Photographer (demo)', 900000, 'approved', 'en', 'C5', 0.4, 0.02, 42000, 0],
  ['CR-0015', 'From Chitral to Dubai', 'video', 'FG-SHJ-030', 24, 'From the mountains of Chitral to Dubai', 'origin', 'Origin and sourcing transparency', 'problem_aware', null, 'Shop now', 'Founder', 2000000, 'approved', 'en', 'C6', 1, 0.012, 60000, 0.3],
  ['CR-0016', 'Founder Q&A', 'video', 'FG-SHJ-030', 60, 'Your questions about Shilajit, answered by our founder', 'founder', 'Founder-led trust', 'solution_aware', null, 'Learn more', 'Founder', 1000000, 'in_review', 'en', null, 0, 0, 0, 0],
  ['CR-0017', 'Energy claim draft (rejected)', 'static', 'FG-SHJ-030', null, '[Rejected draft: made an unsupported health claim]', 'claim', 'Performance', 'unaware', null, 'Shop now', 'Freelancer (demo)', 300000, 'rejected', 'en', null, 0, 0, 0, 0],
  ['CR-0018', 'Roman Urdu authenticity hook', 'ugc_video', 'FG-SHJ-030', 20, 'Asli cheez ki pehchan kaise karein?', 'question', 'Authenticity proof', 'solution_aware', null, 'Order karein', 'Creator D (demo)', 2000000, 'approved', 'roman_ur', null, 0, 0, 0, 0],
  ['CR-0019', 'Urdu price static', 'static', 'FG-SHJ-030', null, 'Free delivery across Pakistan', 'offer', 'Value and convenience', 'most_aware', 'Free delivery', 'Order now', 'In-house team', 400000, 'approved', 'ur', null, 0, 0, 0, 0],
  ['CR-0020', 'Sourcing map motion graphic', 'motion', 'FG-SHJ-030', 15, 'Follow a jar from the mountain to your door', 'journey', 'Origin and sourcing transparency', 'problem_aware', null, 'Shop now', 'Motion designer (demo)', 1800000, 'approved', 'en', null, 0, 0, 0, 0],
  ['CR-0021', 'Landing page hero image', 'landing_asset', 'FG-SHJ-030', null, 'Hero: jar on mountain stone', 'visual', 'Origin and sourcing transparency', 'product_aware', null, 'Shop now', 'Photographer (demo)', 1500000, 'approved', 'en', null, 0, 0, 0, 0],
  ['CR-0022', 'Gummies routine (Creator D)', 'ugc_video', 'FG-GUM-001', 16, 'Two gummies, then I start my day', 'routine', 'On-the-go routine', 'unaware', null, 'Shop now', 'Creator D (demo)', 2000000, 'approved', 'en', 'C2', 0.05, 0.019, 28000, 0.39],
];
const COMPLIANCE_OK = { no_medical_claims: true, no_guarantees: true, no_before_after_health: true, substantiated_claims: true, real_testimonials_only: true, pricing_accurate: true, platform_policy: true, creator_consent: true };

export async function initializeGrowth(tx: Tx, brandId: string, opts: { isDemo?: boolean; currency?: string } = {}) {
  await tx`insert into growth.settings (brand_id, is_demo, currency) values (${brandId}, ${opts.isDemo ?? false}, ${opts.currency ?? 'PKR'}) on conflict do nothing`;
  for (const k of ['meta_pixel', 'meta_capi', 'ga4_purchase', 'gads_conversion', 'utm_coverage', 'purchase_dedup', 'currency', 'conversion_value', 'consent', 'shopify_customer_events'])
    await tx`insert into growth.tracking_checks (brand_id, key) values (${brandId}, ${k}) on conflict do nothing`;
}

async function insertMany(tx: Tx, table: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 400) await tx`insert into ${tx(table)} ${tx(rows.slice(i, i + 400) as never)}`;
}

export async function seedGrowthDemo(tx: Tx, ctx: Ctx) {
  const T = ctx.today; const B = ctx.brandId; const r = rng(7);
  const [brand] = await tx`select is_demo from core.brands where id = ${B}`;
  if (!brand?.is_demo) throw new Error('Demo data can only be created in a demo brand');
  await initializeGrowth(tx, B, { isDemo: true });
  await tx`update growth.settings set is_demo = true, ad_tax_bp = 1500, payment_fee_bp = 250, cod_fee_bp = 400, default_courier_cost_minor = 25000, default_rto_cost_minor = 15000,
    default_packaging_cost_minor = 3000, damage_rate_bp = 1000, monthly_opex_minor = 30000000, target_cpa_minor = 120000, target_roas_bp = 25000, target_mer_bp = 30000,
    monthly_ad_budget_minor = 70000000, monthly_revenue_target_minor = 220000000, min_spend_minor = 500000, min_conversions = 10, min_days = 5 where brand_id = ${B}`;

  // --- Profit: products, effective-dated costs, capital, monthly expenses (through Profit's own service functions).
  const { initializeBrandFinance } = await import('@/modules/profit/coa');
  const P = await import('@/modules/profit/service');
  await initializeBrandFinance(tx, B, 'PKR');
  const pctx = { brandId: B, userId: ctx.userId, today: T };
  const PID: Record<string, string> = {};
  for (const [sku, p] of Object.entries(PRICES)) {
    const id = PID[sku] = await P.upsertProduct(tx, pctx, { sku, name: p.name, defaultPriceMinor: p.gross });
    await tx`update profit.products set shopify_variant_id = ${'demo-' + sku} where id = ${id}`;
    await P.setProductCost(tx, pctx, { productId: id, effectiveFrom: addDaysIso(T, -200), components: p.cost as never, notes: 'Demo sample cost (matches the Supply demo standard cost).' });
  }
  const cats = new Map((await tx`select key, id from profit.categories where brand_id = ${B}`).map((c) => [c.key as string, c.id as string]));
  const [bank] = await tx`select id from profit.accounts where brand_id = ${B} and system_key = 'bank'`;

  // --- Ad accounts and campaigns.
  const acc = async (provider: string, ext: string, name: string, currency: string, fx: string, market: string) => {
    const [a] = await tx`insert into growth.ad_accounts (brand_id, provider, external_id, name, currency, market, status, fx_to_brand, max_daily_budget_minor, verified_at, last_synced_at)
      values (${B}, ${provider}, ${ext}, ${name}, ${currency}, ${market}, 'demo', ${fx}, ${currency === 'PKR' ? 2000000 : 20000}, now(), now()) returning id`;
    return a!.id as string;
  };
  const A = { PK: await acc('meta', 'DEMO-act-PK', 'Earthly Elementals PK (demo)', 'PKR', '1', 'PK'), AE: await acc('meta', 'DEMO-act-AE', 'Earthly Elementals UAE (demo)', 'AED', '75.5', 'AE'),
    G: await acc('google_ads', 'DEMO-123-456-7890', 'Earthly Elementals Google Ads (demo)', 'PKR', '1', 'PK') };
  const C: Record<string, string> = {};
  for (const c of CAMPAIGNS) {
    const [row] = await tx`insert into growth.campaigns (brand_id, ad_account_id, external_id, name, channel, campaign_type, objective, status, optimization_event, attribution_setting, daily_budget_minor, product_sku, market, utm_campaign, started_on)
      values (${B}, ${A[c.account]}, ${'DEMO-' + c.key}, ${c.name}, ${c.account === 'G' ? 'google_ads' : 'meta'}, ${c.type ?? null}, ${c.objective}, 'ACTIVE', ${c.account === 'G' ? 'conversions' : 'PURCHASE'},
        ${c.account === 'G' ? 'data_driven' : '7d_click_1d_view'}, ${c.budget}, ${c.sku}, ${c.market}, ${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}, ${addDaysIso(T, Math.max(c.start, -120))}) returning id`;
    C[c.key] = row!.id as string;
    await tx`insert into growth.ad_sets (brand_id, campaign_id, external_id, name, status, optimization_goal, audience, daily_budget_minor)
      values (${B}, ${C[c.key]!}, ${'DEMO-AS-' + c.key}, ${c.name + ' — main ad set'}, 'ACTIVE', ${c.account === 'G' ? 'conversions' : 'OFFSITE_CONVERSIONS'}, ${c.key === 'C5' ? 'Website visitors 30 days (excl. purchasers)' : c.market === 'AE' ? 'UAE, 25-55, broad' : 'Pakistan, 24-55, broad'}, ${c.budget})`;
  }

  // --- Hooks, angles, creatives, ads.
  const H = new Map<string, string>(); const AN = new Map<string, string>();
  for (const c of CREATIVES) {
    if (!H.has(c[5])) { const [h] = await tx`insert into growth.hooks (brand_id, text, hook_type, language) values (${B}, ${c[5]}, ${c[6]}, ${c[14]}) returning id`; H.set(c[5], h!.id as string); }
    if (!AN.has(c[7])) { const [a] = await tx`insert into growth.angles (brand_id, name, awareness_stage) values (${B}, ${c[7]}, ${c[8]}) returning id`; AN.set(c[7], a!.id as string); }
  }
  const CRI: Record<string, string> = {};
  const adOf: Record<string, { adId: string; creative: CR }[]> = {};
  // Demo creatives carry fixed codes; move the counter past them so creatives added later get the next free code.
  await tx`insert into growth.counters (brand_id, key, next_value) values (${B}, 'creative', ${Math.max(...CREATIVES.map((c) => Number(c[0].slice(3)))) + 1})
    on conflict (brand_id, key) do update set next_value = greatest(growth.counters.next_value, excluded.next_value)`;
  for (const c of CREATIVES) {
    const camp = CAMPAIGNS.find((x) => x.key === c[15]);
    const published = c[15] ? addDaysIso(T, c[0] === 'CR-0022' ? -3 : Math.max(camp!.start, -120)) : null;
    const [row] = await tx`insert into growth.creatives (brand_id, code, name, format, product_sku, duration_s, aspect_ratio, language, target_audience, awareness_stage, hook_id, angle_id, offer, cta, creator,
        production_cost_minor, created_on, published_on, tags, approval_status, compliance, usage_rights, approved_at, asset_url)
      values (${B}, ${c[0]}, ${c[1]}, ${c[2]}, ${c[3]}, ${c[4]}, ${c[2] === 'static' || c[2] === 'carousel' || c[2] === 'photo' ? '1:1' : '9:16'}, ${c[14]}, ${c[15] === 'C6' ? 'UAE adults 25-55' : 'Pakistan adults 24-55'},
        ${c[8]}, ${H.get(c[5])!}, ${AN.get(c[7])!}, ${c[9]}, ${c[10]}, ${c[11]}, ${c[12]}, ${published ? addDaysIso(published, -7) : addDaysIso(T, -5)}, ${published},
        ${[c[6], c[2]]}, ${c[13]}, ${tx.json((c[13] === 'approved' ? COMPLIANCE_OK : c[13] === 'rejected' ? { ...COMPLIANCE_OK, no_medical_claims: false, substantiated_claims: false } : {}) as never)},
        ${c[11].startsWith('Creator') ? 'paid_until:' + addDaysIso(T, 180) : 'owned'}, ${c[13] === 'approved' ? new Date() : null}, null) returning id`;
    CRI[c[0]] = row!.id as string;
    await tx`insert into growth.creative_versions (brand_id, creative_id, version, change_note) values (${B}, ${CRI[c[0]]!}, 1, 'Demo: first version')`;
    if (c[15]) {
      const [ad] = await tx`insert into growth.ads (brand_id, campaign_id, external_id, name, status, creative_id, landing_url, started_on)
        values (${B}, ${C[c[15]]!}, ${'DEMO-AD-' + c[0]}, ${c[1]}, 'ACTIVE', ${CRI[c[0]]!}, ${'https://example.com/products/' + (c[3] ?? 'collection').toLowerCase()}, ${published}) returning id`;
      (adOf[c[15]] ??= []).push({ adId: ad!.id as string, creative: c });
    }
  }
  const [rsa] = await tx`insert into growth.ads (brand_id, campaign_id, external_id, name, status, landing_url, started_on) values (${B}, ${C.C7!}, 'DEMO-AD-RSA', 'Brand responsive search ad', 'ACTIVE', 'https://example.com/', ${addDaysIso(T, -120)}) returning id`;
  await tx`update growth.creatives set current_version = 2 where id = ${CRI['CR-0001']!}`;
  await tx`insert into growth.creative_versions (brand_id, creative_id, version, change_note) values (${B}, ${CRI['CR-0001']!}, 2, 'Demo: re-cut with a faster first 3 seconds')`;

  // --- Orders derived from the Supply demo's daily sales (last 90 days).
  const demand = await tx`select i.sku, d.day::text, d.quantity::int as q from supply.demand_daily d join supply.items i on i.id = d.item_id where d.brand_id = ${B} and d.day >= ${addDaysIso(T, -90)} and d.day < ${T} order by d.day, i.sku`;
  const dem = demand.length ? demand.map((x) => ({ sku: x.sku as string, day: x.day as string, q: x.q as number }))
    : Array.from({ length: 90 }, (_, k) => addDaysIso(T, -90 + k)).flatMap((day) => [['FG-SHJ-030', 9], ['FG-GUM-001', 4], ['FG-MOR-100', 3], ['BN-SHJ-GUM', 1]].map(([sku, n]) => ({ sku: sku as string, day, q: Math.round((n as number) * (0.6 + r() * 0.8)) })));
  const orders: Record<string, unknown>[] = [];
  const pool: string[] = []; let n = 1, cust = 1;
  const attributed: Record<string, Record<string, number>> = {};   // campaign -> day -> orders
  const byCreative: Record<string, Record<string, number>> = {};
  const pickWeighted = <T,>(xs: [T, number][]) => { const tot = xs.reduce((s, x) => s + x[1], 0); let v = r() * tot; for (const [k, w] of xs) { v -= w; if (v <= 0) return k; } return xs[xs.length - 1]![0]; };
  for (const d of dem) {
    const age = daysBetween(d.day, T);
    for (let k = 0; k < d.q; k++) {
      const w = WEIGHTS[d.sku]!.filter(([ch]) => ch !== 'C3' || age <= 45);
      let ch = pickWeighted(w);
      if (d.sku === 'FG-SHJ-030' && age <= 4 && r() < 0.06) ch = 'C6';
      const isCamp = ch.startsWith('C');
      const returning = ch === 'email' || (ch === 'C5' && r() < 0.5) || (!isCamp && r() < 0.35);
      const key = returning && pool.length > 20 ? pool[Math.floor(r() * pool.length)]! : `C${String(cust++).padStart(5, '0')}`;
      if (!returning || pool.length <= 20) pool.push(key);
      const p = PRICES[d.sku]!; const gross = p.gross; const disc = Math.round(gross * p.discountPct / 100);
      const isCod = r() < 0.8;
      const rtoRate = returning ? 0.06 : RTO[d.sku]!;
      const st = r() < CANCEL[d.sku]! ? 'cancelled' : age <= 5 && r() < 0.85 - age * 0.12 ? 'in_transit' : r() < rtoRate ? 'rto' : 'delivered';
      const net = gross - disc;
      const settled = st === 'delivered' && (!isCod || age > 10);
      let creativeId: string | null = null;
      if (isCamp && adOf[ch]) {
        const ads = adOf[ch]!.filter((a) => a.creative[0] !== 'CR-0022' || age <= 3);
        const cr = pickWeighted(ads.map((a) => [a.creative, ch === 'C1' && a.creative[0] === 'CR-0001' && age <= 10 ? a.creative[16] * (1 - 0.06 * (11 - age)) : a.creative[16]] as [CR, number]));
        creativeId = CRI[cr[0]]!;
        (byCreative[cr[0]] ??= {})[d.day] = ((byCreative[cr[0]] ?? {})[d.day] ?? 0) + (st === 'cancelled' ? 0 : 1);
      }
      if (isCamp && st !== 'cancelled') (attributed[ch] ??= {})[d.day] = ((attributed[ch] ?? {})[d.day] ?? 0) + 1;
      orders.push({ brand_id: B, order_ref: `DEMO-EE-${String(n++).padStart(5, '0')}`, day: d.day, product_sku: d.sku, qty: 1, gross_minor: gross, discount_minor: disc, shipping_charged_minor: 0,
        channel: isCamp ? (ch === 'C7' ? 'google_ads' : 'meta') : ch, campaign_id: isCamp ? C[ch] : null, creative_id: creativeId, customer_key: key, is_new_customer: !returning || pool.length <= 21,
        is_cod: isCod, market: ch === 'C6' ? 'AE' : 'PK', status: st, courier_cost_minor: st === 'cancelled' ? 0 : ch === 'C6' ? 120000 : 25000, rto_cost_minor: st === 'rto' ? 15000 : 0, refund_minor: 0,
        collected_minor: st === 'cancelled' ? 0 : !isCod ? net : settled ? net : 0, landing_page: d.sku === 'BN-SHJ-GUM' ? '/products/bundle' : `/products/${d.sku.toLowerCase()}`, device: r() < 0.82 ? 'mobile' : 'desktop' });
    }
  }
  await insertMany(tx, 'growth.demo_orders', orders);

  // --- Daily ad insights (ad level, then summed to campaign level so the two always agree).
  const insights: Record<string, unknown>[] = [];
  const campDay: Record<string, Record<string, Record<string, number>>> = {};
  const avg = (ch: string, day: string) => { let s = 0; for (let k = -3; k <= 3; k++) s += attributed[ch]?.[addDaysIso(day, k)] ?? 0; return s / 7; };
  for (const c of CAMPAIGNS) {
    for (let age = Math.min(90, -c.start); age >= 1; age--) {
      const day = addDaysIso(T, -age);
      const fatigue = c.key === 'C1' && age <= 10 ? (11 - age) / 10 : 0;           // 0..1 over the last 10 days
      let spend = c.key === 'C6' ? Math.round(6000 * 75.5 * (0.9 + r() * 0.2)) : Math.round(c.cpa * (1 + 0.35 * fatigue) * Math.max(avg(c.key, day), 0.3) * (0.88 + r() * 0.24));
      if (c.key === 'C4') spend = Math.round(spend * 1);
      const ads = c.key === 'C7' ? [{ adId: rsa!.id as string, creative: null as CR | null }] : adOf[c.key]!.filter((a) => a.creative[0] !== 'CR-0022' || age <= 3).map((a) => ({ adId: a.adId, creative: a.creative as CR | null }));
      const wsum = ads.reduce((s, a) => s + (a.creative ? (c.key === 'C1' && a.creative[0] === 'CR-0001' ? a.creative[16] * (1 + 0.3 * fatigue) : a.creative[16]) : 1), 0);
      for (const a of ads) {
        const cr = a.creative;
        const w = (cr ? (c.key === 'C1' && cr[0] === 'CR-0001' ? cr[16] * (1 + 0.3 * fatigue) : cr[16]) : 1) / wsum;
        const s = Math.round(spend * w);
        const cpm = (cr ? cr[18] : 55000) * (0.9 + r() * 0.2) * (cr?.[0] === 'CR-0001' ? 1 + 0.15 * fatigue : 1);
        const imp = Math.round(s * 1000 / cpm);
        const ctr = (cr ? cr[17] : 0.06) * (0.9 + r() * 0.2) * (cr?.[0] === 'CR-0001' ? 1 - 0.4 * fatigue : 1);
        const link = Math.round(imp * ctr);
        const freq = (c.key === 'C5' ? 3.2 : c.key === 'C7' ? 1.1 : 1.35) * (cr?.[0] === 'CR-0001' ? 1 + 0.9 * fatigue : 1);
        const real = cr ? byCreative[cr[0]]?.[day] ?? 0 : attributed.C7?.[day] ?? 0;
        const purchases = Math.round(real * c.overclaim * (0.85 + r() * 0.3) * 100) / 100 + (c.key === 'C5' ? Math.round(r() * 100) / 100 : 0);
        const value = Math.round(purchases * (c.sku ? PRICES[c.sku]!.gross : 380000));
        const fx = c.account === 'AE' ? 75.5 : 1;
        const isVideo = cr && cr[19] > 0;
        const row = { brand_id: B, level: 'ad', entity_id: a.adId, campaign_id: C[c.key], day, source: 'demo', currency: c.account === 'AE' ? 'AED' : 'PKR',
          spend_minor: Math.round(s / fx), fx_rate: String(fx), spend_brand_minor: s, impressions: imp, reach: Math.round(imp / freq), clicks: Math.round(link * 1.6), link_clicks: link,
          outbound_clicks: Math.round(link * 0.95), landing_page_views: Math.round(link * 0.78), add_to_cart: Math.round(link * 0.09), initiate_checkout: Math.round(link * 0.05),
          purchases, purchase_value_minor: Math.round(value / fx), purchase_value_brand_minor: value,
          video_plays: isVideo ? Math.round(imp * 0.45) : null, video_p25: isVideo ? Math.round(imp * cr![19] * (cr![0] === 'CR-0001' ? 1 - 0.3 * fatigue : 1)) : null,
          video_p50: isVideo ? Math.round(imp * cr![19] * 0.55) : null, video_p75: isVideo ? Math.round(imp * cr![19] * 0.35) : null, video_p100: isVideo ? Math.round(imp * cr![19] * 0.2) : null,
          engagements: Math.round(imp * 0.012), attribution_setting: c.account === 'G' ? 'data_driven' : '7d_click_1d_view' };
        insights.push(row);
        const agg = ((campDay[c.key] ??= {})[day] ??= {});
        for (const k of ['spend_minor', 'spend_brand_minor', 'impressions', 'reach', 'clicks', 'link_clicks', 'outbound_clicks', 'landing_page_views', 'add_to_cart', 'initiate_checkout', 'purchase_value_minor', 'purchase_value_brand_minor', 'video_plays', 'video_p25', 'video_p50', 'video_p75', 'video_p100', 'engagements'])
          agg[k] = (agg[k] ?? 0) + Number((row as Record<string, unknown>)[k] ?? 0);
        agg.purchases = Math.round(((agg.purchases ?? 0) + purchases) * 100) / 100;
      }
    }
  }
  for (const c of CAMPAIGNS) for (const [day, agg] of Object.entries(campDay[c.key] ?? {}))
    insights.push({ brand_id: B, level: 'campaign', entity_id: C[c.key], campaign_id: C[c.key], day, source: 'demo', currency: c.account === 'AE' ? 'AED' : 'PKR', fx_rate: c.account === 'AE' ? '75.5' : '1',
      attribution_setting: c.account === 'G' ? 'data_driven' : '7d_click_1d_view', ...agg });
  await insertMany(tx, 'growth.insights_daily', insights.map((x) => ({ reach: null, outbound_clicks: null, landing_page_views: null, add_to_cart: null, initiate_checkout: null, video_plays: null, video_p25: null, video_p50: null, video_p75: null, video_p100: null, engagements: null, ...x })));
  // Placement and device breakdowns (last 30 days) for the two largest campaigns.
  const bd: Record<string, unknown>[] = [];
  for (const key of ['C1', 'C2'] as const) {
    const tot = Object.entries(campDay[key] ?? {}).filter(([d]) => d >= addDaysIso(T, -30)).reduce((s, [, a]) => ({ spend: s.spend + (a.spend_brand_minor ?? 0), imp: s.imp + (a.impressions ?? 0), clk: s.clk + (a.link_clicks ?? 0), p: s.p + (a.purchases ?? 0), v: s.v + (a.purchase_value_brand_minor ?? 0) }), { spend: 0, imp: 0, clk: 0, p: 0, v: 0 });
    for (const [dim, vals] of [['placement', [['Facebook Feed', 0.32, 0.9], ['Instagram Feed', 0.25, 1.1], ['Instagram Reels', 0.28, 1.2], ['Facebook Reels', 0.1, 0.7], ['Audience Network', 0.05, 0.3]]], ['device', [['Mobile app', 0.86, 1.05], ['Desktop', 0.14, 0.7]]]] as const)
      for (const [v, share, eff] of vals) bd.push({ brand_id: B, campaign_id: C[key], period_start: addDaysIso(T, -30), period_end: addDaysIso(T, -1), dimension: dim, value: v, spend_brand_minor: Math.round(tot.spend * share),
        impressions: Math.round(tot.imp * share), clicks: Math.round(tot.clk * share * eff), purchases: Math.round(tot.p * share * eff * 100) / 100, purchase_value_brand_minor: Math.round(tot.v * share * eff) });
  }
  await insertMany(tx, 'growth.insight_breakdowns', bd);

  // --- Profit ledger: capital, Meta/Google invoices (spend + advertising tax), other marketing and operating expenses.
  await P.addCapital(tx, pctx, { date: addDaysIso(T, -95), moneyAccountId: bank!.id, amountMinor: 250000000, notes: 'Demo capital', idempotencyKey: 'growth-demo-capital' });
  const months = [...new Set(Array.from({ length: 90 }, (_, k) => addDaysIso(T, -90 + k).slice(0, 7)))];
  for (const m of months) {
    // Delivered orders become one summary sale per month in Profit (revenue on delivery); settled COD is cash received.
    const [yy0, mm0] = m.split('-').map(Number) as [number, number];
    const monthEnd = new Date(Date.UTC(yy0, mm0, 0)).toISOString().slice(0, 10);
    const saleDate = monthEnd < T ? monthEnd : addDaysIso(T, -1);
    const delivered = orders.filter((o) => (o.day as string).startsWith(m) && o.status === 'delivered');
    if (delivered.length) {
      const lines = Object.keys(PRICES).map((sku) => { const os = delivered.filter((o) => o.product_sku === sku); return { productId: PID[sku]!, quantity: String(os.length), unitPriceMinor: PRICES[sku]!.gross, discountMinor: os.reduce((a, o) => a + Number(o.discount_minor), 0) }; }).filter((l) => l.quantity !== '0');
      await P.recordSale(tx, pctx, { date: saleDate, channel: 'shopify', customerName: 'Courier COD receivable (demo)', lines, paidNowMinor: delivered.reduce((a, o) => a + Number(o.collected_minor), 0), moneyAccountId: bank!.id,
        idempotencyKey: `growth-demo-sales-${m}`, reference: `Demo delivered orders ${m}`, notes: 'Demo summary of delivered orders (fictional).' });
    }
    if (m >= T.slice(0, 7)) continue;
    const [yy, mm] = m.split('-').map(Number) as [number, number];
    const end = new Date(Date.UTC(yy, mm, 0)).toISOString().slice(0, 10);
    const sumMonth = (keys: string[]) => keys.reduce((s, k) => s + Object.entries(campDay[k] ?? {}).filter(([d]) => d.startsWith(m)).reduce((a, [, x]) => a + (x.spend_brand_minor ?? 0), 0), 0);
    const meta = sumMonth(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']), google = sumMonth(['C7']);
    const bill = (key: string, amount: number, vendor: string, extra: { key: string; amount: number }[] = []) => amount > 0 ? P.recordBill(tx, pctx, { date: end, vendorName: vendor, paymentStatus: 'paid', moneyAccountId: bank!.id,
      lines: [{ categoryId: cats.get(key)!, amountMinor: amount, description: `Demo ${vendor} ${m}` }, ...extra.filter((e) => e.amount > 0).map((e) => ({ categoryId: cats.get(e.key)!, amountMinor: e.amount, description: 'Demo advertising tax' }))],
      idempotencyKey: `growth-demo-${key}-${m}`, notes: 'Demo expense (fictional).' }) : null;
    await bill('meta_ads', meta, 'Meta Platforms (demo)', [{ key: 'advertising_tax', amount: Math.round(meta * 0.15) }]);
    await bill('google_ads', google, 'Google Ads (demo)', [{ key: 'advertising_tax', amount: Math.round(google * 0.15) }]);
    await bill('influencers', 6000000, 'Creator payments (demo)');
    await bill('photography', 1500000, 'Photographer (demo)');
    await bill('rent', 8000000, 'Office rent (demo)');
    await bill('salaries', 18000000, 'Team salaries (demo)');
    await bill('software', 1200000, 'Software subscriptions (demo)');
  }

  // --- Funnel (Shopify-style and GA4 kept separate), page speed, SEO, email.
  const funnel: Record<string, unknown>[] = [];
  const byDay = new Map<string, { n: number; rev: number; mob: number; pages: Record<string, number> }>();
  for (const o of orders) { const x = byDay.get(o.day as string) ?? { n: 0, rev: 0, mob: 0, pages: {} }; x.n++; x.rev += Number(o.gross_minor) - Number(o.discount_minor); if (o.device === 'mobile') x.mob++; x.pages[o.landing_page as string] = (x.pages[o.landing_page as string] ?? 0) + 1; byDay.set(o.day as string, x); }
  for (const [day, x] of byDay) {
    const cvr = 0.016 * (0.9 + r() * 0.2);
    const sessions = Math.round(x.n / cvr);
    const row = (source: string, dimension: string, value: string, share: number, cv: number, purchases: number) => {
      const s = Math.round(sessions * share);
      funnel.push({ brand_id: B, source, day, dimension, value, sessions: s, product_views: Math.round(s * 0.55), add_to_cart: Math.round(s * 0.07 * cv), begin_checkout: Math.round(s * 0.035 * cv), purchases, revenue_minor: Math.round(x.rev * (purchases / x.n || 0)) });
    };
    row('demo_shopify', 'all', 'all', 1, 1, x.n);
    row('demo_shopify', 'device', 'mobile', 0.84, 0.95, x.mob);
    row('demo_shopify', 'device', 'desktop', 0.16, 1.3, x.n - x.mob);
    for (const [pg, k] of Object.entries(x.pages)) row('demo_shopify', 'landing_page', pg, k / x.n, 1, k);
    const ga = Math.round(x.n * 0.82);   // GA4 typically records fewer purchases (consent, blockers): shown, not "fixed"
    funnel.push({ brand_id: B, source: 'demo_ga4', day, dimension: 'all', value: 'all', sessions: Math.round(sessions * 0.93), product_views: Math.round(sessions * 0.5), add_to_cart: Math.round(sessions * 0.062), begin_checkout: Math.round(sessions * 0.031), purchases: ga, revenue_minor: Math.round(x.rev * 0.82) });
  }
  await insertMany(tx, 'growth.funnel_daily', funnel);
  await insertMany(tx, 'growth.page_speed', [
    { brand_id: B, url: 'https://example.com/products/fg-shj-030', strategy: 'mobile', performance_score: 48, lcp_ms: 4300, cls: '0.18', inp_ms: 310, tbt_ms: 620, source: 'demo' },
    { brand_id: B, url: 'https://example.com/products/fg-shj-030', strategy: 'desktop', performance_score: 82, lcp_ms: 1900, cls: '0.05', inp_ms: 120, tbt_ms: 150, source: 'demo' },
    { brand_id: B, url: 'https://example.com/products/bundle', strategy: 'mobile', performance_score: 55, lcp_ms: 3800, cls: '0.09', inp_ms: 260, tbt_ms: 480, source: 'demo' },
  ]);
  const queries: [string, string, number, number, number][] = [['shilajit price in pakistan', '/products/fg-shj-030', 900, 0.045, 4.2], ['pure shilajit', '/products/fg-shj-030', 700, 0.03, 6.1], ['shilajit gummies', '/products/fg-gum-001', 1200, 0.008, 8.4],
    ['moringa powder', '/products/fg-mor-100', 1500, 0.012, 11.3], ['how to use moringa powder', '/blogs/moringa-breakfast', 600, 0.05, 3.5], ['earthly elementals', '/', 250, 0.42, 1.1], ['chitral shilajit', '/pages/our-source', 300, 0.06, 5.2], ['shilajit resin', '/products/fg-shj-030', 800, 0.015, 9.6]];
  const seo: Record<string, unknown>[] = [];
  for (let age = 90; age >= 3; age--) {
    const day = addDaysIso(T, -age); const g = 1 + (90 - age) / 300;
    let tc = 0, ti = 0;
    for (const [qq, page, imp, ctr, pos] of queries) { const i = Math.round(imp / 30 * g * (0.8 + r() * 0.4)); const c = Math.round(i * ctr * (0.8 + r() * 0.4)); tc += c; ti += i; seo.push({ brand_id: B, source: 'demo', day, query: qq, page, clicks: c, impressions: i, position: (pos * (0.9 + r() * 0.2)).toFixed(2) }); }
    seo.push({ brand_id: B, source: 'demo', day, query: '', page: '', clicks: tc, impressions: ti, position: '7.40' });
  }
  await insertMany(tx, 'growth.seo_daily', seo);
  const emailOrders = orders.filter((o) => o.channel === 'email' && o.status !== 'cancelled');
  const flows: [string, string, string, number][] = [['welcome', 'Welcome series', 'flow', 0.25], ['abandoned_checkout', 'Abandoned checkout', 'flow', 0.35], ['post_purchase', 'Post-purchase education', 'flow', 0.15], ['replenishment', 'Replenishment reminder (Shilajit, day 35)', 'flow', 0.25]];
  const em: Record<string, unknown>[] = [];
  for (const [ft, name, kind, share] of flows) {
    const conv = Math.round(emailOrders.length * share);
    em.push({ brand_id: B, provider: 'demo', kind, external_id: 'DEMO-' + ft, name, flow_type: ft, period_start: addDaysIso(T, -90), period_end: addDaysIso(T, -1), sent: conv * 60, delivered: conv * 58, clicks: conv * 9, opens: null,
      conversions: Math.round(conv * 1.3), attributed_revenue_minor: Math.round(conv * 1.3 * 380000), unsubscribes: Math.round(conv * 0.8), cost_minor: 0 });
  }
  em.push({ brand_id: B, provider: 'demo', kind: 'campaign', external_id: 'DEMO-CAMP-1', name: 'Monthly newsletter: sourcing trip', flow_type: null, period_start: addDaysIso(T, -40), period_end: addDaysIso(T, -40), sent: 4200, delivered: 4100, clicks: 160, opens: null, conversions: 9, attributed_revenue_minor: 3400000, unsubscribes: 21, cost_minor: 450000 });
  await insertMany(tx, 'growth.email_stats', em);
  await insertMany(tx, 'growth.influencer_deals', [
    { brand_id: B, creator: 'Creator A (demo)', platform: 'Instagram', deal_type: 'paid', product_sku: 'FG-SHJ-030', content_format: 'Reel + 3 stories', discount_code: 'DEMOA10', fee_minor: 6000000, gifted_cost_minor: 67500, shipping_minor: 25000, start_on: addDaysIso(T, -60), end_on: addDaysIso(T, -45), usage_rights: 'paid_until:' + addDaysIso(T, 180), creative_id: CRI['CR-0004'] },
    { brand_id: B, creator: 'Creator B (demo)', platform: 'TikTok', deal_type: 'hybrid', product_sku: 'FG-GUM-001', content_format: 'UGC video', discount_code: 'DEMOB10', fee_minor: 2500000, gifted_cost_minor: 45000, shipping_minor: 25000, commission_bp: 1000, start_on: addDaysIso(T, -80), usage_rights: 'paid_until:' + addDaysIso(T, 120), creative_id: CRI['CR-0005'] },
    { brand_id: B, creator: 'Creator E (demo)', platform: 'Instagram', deal_type: 'gifting', product_sku: 'FG-MOR-100', content_format: 'Story mention', discount_code: 'DEMOE', gifted_cost_minor: 24500, shipping_minor: 25000, start_on: addDaysIso(T, -30), usage_rights: 'none' },
  ].map((x) => ({ fee_minor: 0, commission_bp: 0, end_on: null, creative_id: null, ...x })));

  // --- Briefs, production, experiments, CRO, research, competitors, plans, content, knowledge, tracking, proposals.
  const code = async (key: string, prefix: string) => ((await tx`select growth.next_code(${B}, ${key}, ${prefix}) as c`)[0]!.c as string);
  const brief = async (title: string, sku: string, status: string, body: Record<string, unknown>, extra: Record<string, unknown>) => {
    const [b] = await tx`insert into growth.briefs ${tx({ brand_id: B, code: await code('brief', 'BR'), title, product_sku: sku, status, body: tx.json(body as never), compliance: tx.json(COMPLIANCE_OK as never), source: 'template', ...extra } as never)} returning id`;
    return b!.id as string;
  };
  const b1 = await brief('Gummies: 3 new UGC hooks for scaling', 'FG-GUM-001', 'approved', { script: 'Hook (0-3 s) -> show the bottle -> one routine moment -> how many to take (as on the label) -> CTA. No health claims.', shot_list: ['Close-up opening the bottle', 'Creator at desk taking gummies', 'Label with directions in frame'], creator_requirements: 'Female 25-35, natural light, speaks Roman Urdu' },
    { persona: 'Busy professional who dislikes the taste of resin (hypothesis)', awareness_stage: 'solution_aware', angle: 'Taste and convenience', hooks: ['No spoon, no taste, no mess', 'My desk-drawer routine', 'Resin was not for me. This is.'], format: 'ugc_video', cta: 'Shop now', objective: 'Replace fatiguing hooks and keep CPA under break-even' });
  const b2 = await brief('Shilajit: replacement for the fatiguing origin video', 'FG-SHJ-030', 'in_review', { script: 'Open on hands holding the resin at the source (first 3 s), cut to the purity check, end with the jar and delivery promise.', shot_list: ['Hands with resin, mountain behind', 'Purity check close-up', 'Jar and box on table'] },
    { persona: 'Health-conscious buyer worried about fake products (hypothesis)', awareness_stage: 'problem_aware', angle: 'Authenticity proof', hooks: ['What fake Shilajit does not want you to see', 'Same mountain, new season'], format: 'video', cta: 'Shop now', objective: 'Creative refresh for Shilajit Resin Acquisition' });
  await brief('Moringa: COD-friendly reassurance static', 'FG-MOR-100', 'draft', { script: 'Static with delivery timeline and how to confirm the order on WhatsApp.' }, { persona: 'First-time buyer, price sensitive (hypothesis)', awareness_stage: 'product_aware', angle: 'Everyday nutrition habit', hooks: ['Confirm in one tap, pay on delivery'], format: 'static', cta: 'Order now', objective: 'Reduce cancellations and RTO on the launch campaign' });
  const tasks: [string, string, number, string | null, string | null, string][] = [
    ['UGC hook 1: no spoon, no taste', 'design_recording', 3, b1, null, 'Creator D (demo)'], ['UGC hook 2: desk-drawer routine', 'script', 5, b1, null, 'Creator B (demo)'], ['UGC hook 3: resin was not for me', 'brief', 9, b1, null, 'Content team'],
    ['Origin video re-cut', 'editing', -2, b2, null, 'Video editor'], ['Founder Q&A edit', 'review', 1, null, CRI['CR-0016']!, 'Founder'], ['Roman Urdu authenticity hook', 'ready_to_test', 4, null, CRI['CR-0018']!, 'Media buyer'],
    ['Gummies routine (Creator D)', 'live', -3, null, CRI['CR-0022']!, 'Media buyer'], ['Chitral origin story', 'analyzed', -30, null, CRI['CR-0001']!, 'Media buyer'], ['Moringa recipe carousel', 'idea', 14, null, null, 'Content team'],
  ];
  for (const [title, stage, due, briefId, crId, who] of tasks) {
    const [t] = await tx`insert into growth.production_tasks (brand_id, title, stage, brief_id, creative_id, assignee, due_on, product_sku, budget_minor) values (${B}, ${title}, ${stage}, ${briefId}, ${crId}, ${who}, ${addDaysIso(T, due)}, ${briefId === b2 || crId === CRI['CR-0001'] ? 'FG-SHJ-030' : 'FG-GUM-001'}, 2000000) returning id`;
    await tx`insert into growth.production_events (brand_id, task_id, to_stage, note) values (${B}, ${t!.id}, ${stage}, 'Demo history')`;
  }
  const exp = async (e: Record<string, unknown>, vs: Record<string, unknown>[]) => {
    const [x] = await tx`insert into growth.experiments ${tx({ brand_id: B, code: await code('experiment', 'EX'), ...e } as never)} returning id`;
    for (const v of vs) await tx`insert into growth.experiment_variants ${tx({ brand_id: B, experiment_id: x!.id, ...v } as never)}`;
    return x!.id as string;
  };
  await exp({ kind: 'creative', test_variable: 'hook', title: 'Gummies hook test: pain point vs curiosity', hypothesis: 'A pain-point hook ("dislike the taste of resin") converts better than a curiosity hook for gummies.', product_sku: 'FG-GUM-001', target_customer: 'Resin-averse adults (hypothesis)', awareness_stage: 'solution_aware', angle: 'Taste and convenience', format: 'ugc_video', primary_metric: 'cvr', guardrails: 'CPA below break-even; frequency below 2.5', budget_minor: 6000000, start_on: addDaysIso(T, -50), end_on: addDaysIso(T, -36), min_conversions_per_variant: 30, status: 'completed', result: 'winner', learning: 'Pain-point framing for taste converted better for this audience in this period (controlled split).', decision: 'Scale pain-point hook; brief 3 new variants.', next_action: 'Brief BR-0001' },
    [{ name: 'A: curiosity (control)', is_control: true, creative_id: CRI['CR-0006'], spend_minor: 3000000, impressions: 110000, clicks: 1800, sessions: 1650, conversions: 31, revenue_minor: 9296900 },
     { name: 'B: pain point', is_control: false, creative_id: CRI['CR-0005'], spend_minor: 3000000, impressions: 104000, clicks: 2150, sessions: 2000, conversions: 58, revenue_minor: 17394200 }]);
  await exp({ kind: 'creative', test_variable: 'format', title: 'Shilajit format test: demo video vs static', hypothesis: 'A product demonstration video lowers CPA versus a static for cold audiences.', product_sku: 'FG-SHJ-030', awareness_stage: 'solution_aware', format: 'demo_video', primary_metric: 'cvr', budget_minor: 5000000, start_on: addDaysIso(T, -6), end_on: addDaysIso(T, 8), min_conversions_per_variant: 30, status: 'running' },
    [{ name: 'Static (control)', is_control: true, creative_id: CRI['CR-0003'], spend_minor: 900000, impressions: 32000, clicks: 350, sessions: 320, conversions: 6, revenue_minor: 2399400 },
     { name: 'Demo video', is_control: false, creative_id: CRI['CR-0002'], spend_minor: 950000, impressions: 31000, clicks: 500, sessions: 470, conversions: 11, revenue_minor: 4398900 }]);
  await exp({ kind: 'creative', test_variable: 'creator', title: 'UGC creator test: Creator B vs Creator C', hypothesis: 'Creator B’s delivery style converts better than Creator C’s.', product_sku: 'FG-GUM-001', format: 'ugc_video', primary_metric: 'cvr', budget_minor: 4000000, start_on: addDaysIso(T, -80), end_on: addDaysIso(T, -66), min_conversions_per_variant: 30, status: 'completed', result: 'no_difference', learning: 'No significant difference between creators at this sample size; creator choice is not the main lever.', decision: 'Keep both; test hooks instead.' },
    [{ name: 'Creator C (control)', is_control: true, creative_id: CRI['CR-0006'], spend_minor: 2000000, impressions: 70000, clicks: 1200, sessions: 1100, conversions: 36, revenue_minor: 10796400 },
     { name: 'Creator B', is_control: false, creative_id: CRI['CR-0005'], spend_minor: 2000000, impressions: 69000, clicks: 1250, sessions: 1150, conversions: 40, revenue_minor: 11996000 }]);
  const codExp = await exp({ kind: 'checkout', design: 'controlled', title: 'COD verification call before dispatch (Moringa)', hypothesis: 'A confirmation call before dispatch reduces RTO for first-time COD Moringa orders.', product_sku: 'FG-MOR-100', baseline: 'RTO about 40% on launch orders', proposed_change: 'Call or WhatsApp-confirm every first-time COD order before dispatch', primary_metric: 'cvr', guardrails: 'Cancellation rate; dispatch delay under 24 h', start_on: addDaysIso(T, 2), end_on: addDaysIso(T, 30), min_conversions_per_variant: 50, status: 'planned', expected_impact: 'If RTO falls to 25%, the campaign becomes contribution-positive at the current CPA (see simulator).' }, []);
  await exp({ kind: 'pricing', design: 'observational', title: 'Bundle discount 30% vs 20% (before/after)', hypothesis: 'A 20% bundle discount keeps most of the volume and restores margin.', product_sku: 'BN-SHJ-GUM', baseline: '30% discount', proposed_change: '20% discount', primary_metric: 'contribution', start_on: addDaysIso(T, 7), end_on: addDaysIso(T, 35), status: 'planned', expected_impact: 'Contribution per bundle order rises by about Rs 700 before ads.' }, []);
  await exp({ kind: 'shipping_offer', title: 'Free shipping threshold at Rs 5,000', hypothesis: 'A visible free-shipping threshold raises AOV without hurting conversion.', primary_metric: 'aov', guardrails: 'Conversion rate must not fall more than 10%', status: 'planned' }, []);
  const cro: [string, string, string, string, string, string, number, number, number, number, number, string][] = [
    ['/products/fg-shj-030', 'speed', 'Mobile product page loads slowly', 'Mobile LCP 4.3 s and performance score 48 (demo PageSpeed).', 'Mobile LCP 4.3 s; 84% of sessions are mobile.', 'Compress hero images, defer review widget, preload main image.', 5, 4, 2, 4, 1, 'approved'],
    ['/products/fg-shj-030', 'trust', 'Purity and sourcing proof is below the fold', 'Visitors must scroll to see sourcing details.', 'Authenticity is the top objection theme in research items; add-to-cart rate 7% of sessions.', 'Move a short sourcing proof block (photos, process) above the add-to-cart button.', 4, 3, 2, 3, 1, 'proposed'],
    ['/products/bundle', 'pricing', 'Bundle saving shown only as a percentage', 'The page does not show the rupee saving or what is included at a glance.', 'Bundle add-to-cart rate is below Shilajit’s in the demo funnel.', 'Show "You save Rs X" and an itemised list of what is included.', 3, 3, 1, 3, 1, 'proposed'],
    ['/products/fg-mor-100', 'shipping', 'Delivery and COD confirmation not explained', 'High RTO on Moringa launch orders.', 'RTO 40% on Moringa campaign orders.', 'Explain delivery timeline and that the order will be confirmed on WhatsApp before dispatch.', 4, 4, 1, 3, 2, 'proposed'],
    ['/cart', 'upsell', 'No cross-sell from resin to gummies', 'Cart shows no complementary product.', 'Bundle buyers combine the two products; no cart upsell exists.', 'Add a single "Add gummies" cross-sell in the cart drawer.', 3, 2, 2, 2, 2, 'proposed'],
    ['/checkout', 'checkout', 'Checkout asks for email before phone', 'Pakistan COD buyers often have no email.', 'Begin-checkout to purchase is 46% in the demo funnel.', 'Review Shopify checkout settings so phone is the primary contact field (Shopify setting, not theme code).', 4, 2, 1, 2, 2, 'proposed'],
  ];
  for (const [page, area, title, problem, evidence, rec, imp, ev, eff, conf, risk, status] of cro)
    await tx`insert into growth.cro_items (brand_id, code, page, area, title, problem, evidence, recommendation, impact, evidence_strength, effort, confidence, risk, status, source)
      values (${B}, ${await code('cro', 'CRO')}, ${page}, ${area}, ${title}, ${problem}, ${evidence}, ${rec}, ${imp}, ${ev}, ${eff}, ${conf}, ${risk}, ${status}, 'rule')`;
  await tx`update growth.cro_items set experiment_id = ${codExp} where brand_id = ${B} and area = 'shipping'`;
  const research: [string | null, string, string, string, string, number, string][] = [
    ['FG-SHJ-030', 'persona', 'Authenticity-seeking buyer, 28-45', 'Has heard of fake Shilajit; wants proof of source before paying.', 'Demo support chat themes', 14, 'hypothesis'],
    ['FG-GUM-001', 'persona', 'Busy professional who dislikes the taste of resin', 'Wants a routine that takes seconds.', 'Demo review themes', 9, 'validated'],
    ['FG-SHJ-030', 'objection', 'Is it real and pure?', 'Most frequent pre-purchase question theme.', 'Demo support chat themes', 22, 'validated'],
    ['FG-SHJ-030', 'objection', 'Price is higher than marketplace listings', 'Comparison with cheaper unbranded listings.', 'Demo support chat themes', 11, 'hypothesis'],
    ['FG-MOR-100', 'faq', 'How do I use Moringa powder every day?', 'Recipe and dosage-as-on-label questions.', 'Demo support chat themes', 8, 'validated'],
    ['FG-MOR-100', 'buying_trigger', 'Recipe content and family health habits', 'Educational content precedes purchase (hypothesis).', 'Demo creative results', 3, 'hypothesis'],
    [null, 'trust_requirement', 'Cash on delivery and easy confirmation', 'First-time buyers prefer COD and a quick confirmation.', 'Demo order data (80% COD)', 0, 'validated'],
    [null, 'price_sensitivity', 'Bundles bought mainly at 30% off', 'Bundle volume is promotion-led.', 'Demo orders', 0, 'hypothesis'],
  ];
  for (const [sku, kind, title, detail, src, n2, status] of research)
    await tx`insert into growth.research_items (brand_id, product_sku, market, kind, title, detail, evidence_source, evidence_count, status, source) values (${B}, ${sku}, 'PK', ${kind}, ${title}, ${detail}, ${src}, ${n2}, ${status}, 'manual')`;
  for (const [comp, offer, msg, pos, fmt] of [['Competitor A (demo)', 'Buy 2 get 1', 'Lab-tested purity', 'Premium, science-led', 'Static carousel'], ['Competitor B (demo)', '20% off first order', 'Himalayan origin', 'Heritage and tradition', 'UGC video'], ['Competitor C (demo)', 'Free delivery', 'Cheapest price', 'Value', 'Static']])
    await tx`insert into growth.competitor_refs (brand_id, competitor, website, ad_url, product, offer, messaging, positioning, format, observed_on, source, notes)
      values (${B}, ${comp}, 'https://example.com', 'https://www.facebook.com/ads/library/', 'Shilajit resin', ${offer}, ${msg}, ${pos}, ${fmt}, ${addDaysIso(T, -12)}, 'Meta Ad Library (demo reference)', 'Fictional demo reference. No sales or spend data is known for competitors.')`;
  const monthStart = `${T.slice(0, 8)}01`;
  const [plan] = await tx`insert into growth.plans (brand_id, kind, title, period_start, period_end, market, budget_minor, status, source, body) values (${B}, 'monthly', ${'Growth plan ' + T.slice(0, 7)}, ${monthStart}, ${addDaysIso(addDaysIso(monthStart, 32).slice(0, 8) + '01', -1)}, 'PK', 70000000, 'active', 'template',
    ${tx.json({ objective: 'Grow contribution after marketing, not just revenue', audience: 'Pakistan adults 24-55', positioning: 'Authentic, traceable Himalayan wellness', offer: 'Free delivery; bundle discount under review', channels: ['Meta', 'Google Search', 'Email'], creative: 'Replace fatiguing Shilajit hook; 3 new gummies UGC hooks', acquisition: 'Hold Shilajit spend until refresh; scale gummies only after stock is confirmed', conversion: 'Mobile speed fix; sourcing proof above the fold', retention: 'Replenishment flow at day 35', inventory: 'Confirm gummies PO before any budget increase', measurement: 'Contribution after marketing weekly; CPA vs break-even', owners: 'Founder (approvals), media buyer, content team' } as never)}) returning id`;
  for (const [t2, who, due, st] of [['Approve gummies stock confirmation with Supply', 'Founder', 3, 'todo'], ['Launch 3 gummies hooks', 'Media buyer', 10, 'doing'], ['Ship mobile speed fix on an unpublished theme', 'Developer', 12, 'todo'], ['Decide bundle discount', 'Founder', 7, 'todo'], ['Start COD verification test', 'Operations', 2, 'todo']] as const)
    await tx`insert into growth.plan_items (brand_id, plan_id, title, owner, due_on, status) values (${B}, ${plan!.id}, ${t2}, ${who}, ${addDaysIso(T, due)}, ${st})`;
  await tx`insert into growth.plans (brand_id, kind, title, product_sku, market, launch_stage, status, source, budget_minor, period_start, readiness, body) values (${B}, 'launch', 'Moringa Powder launch', 'FG-MOR-100', 'PK', 'optimization', 'active', 'template', 9000000, ${addDaysIso(T, -45)},
    ${tx.json({ stock: true, packaging: true, compliance_docs: false, photography: true, ugc: false, tracking: true, landing_page: true, email: true } as never)}, ${tx.json({ objective: 'Validate demand for Moringa at contribution break-even', offer: 'Launch price', measurement: 'Contribution after RTO' } as never)})`;
  await tx`insert into growth.plans (brand_id, kind, title, market, status, source, body) values (${B}, 'market_entry', 'UAE market entry (draft)', 'AE', 'draft', 'template',
    ${tx.json({ objective: 'Test UAE demand with a small AED budget before committing stock', inventory: 'UAE warehouse is planned only; no fulfilment yet (Supply)', measurement: 'CPA in AED, delivered orders, cross-border courier cost' } as never)})`;
  for (const [ch, title, pillar, days, st] of [['instagram', 'Sourcing trip reel', 'Origin', 2, 'production'], ['tiktok', 'Gummies routine', 'Routine', 4, 'scripting'], ['blog', '3 Moringa breakfast recipes', 'Education', 6, 'scheduled'], ['email', 'Replenishment reminder copy refresh', 'Retention', 9, 'idea'], ['youtube', 'Founder Q&A long form', 'Founder-led', 15, 'idea']] as const)
    await tx`insert into growth.content_items (brand_id, channel, title, pillar, publish_on, status) values (${B}, ${ch}, ${title}, ${pillar}, ${addDaysIso(T, days)}, ${st})`;
  for (const [k, st, ev] of [['meta_pixel', 'passed', 'Demo: Pixel Helper shows PageView/ViewContent/AddToCart/Purchase on the demo store.'], ['meta_capi', 'warning', 'Demo: server events received, event match quality not reviewed.'],
    ['ga4_purchase', 'warning', 'Demo: GA4 records about 82% of Shopify purchases (consent and blockers).'], ['purchase_dedup', 'passed', 'Demo: event_id shared between browser and server events.'], ['utm_coverage', 'warning', 'Demo: email links tagged; some influencer links are not.']] as const)
    await tx`update growth.tracking_checks set status = ${st}, evidence = ${ev}, checked_at = now() where brand_id = ${B} and key = ${k}`;
  await tx`insert into growth.change_proposals (brand_id, ad_account_id, campaign_id, kind, current_config, proposed_config, daily_exposure_change_minor, reason, evidence, source)
    values (${B}, ${A.PK}, ${C.C4!}, 'pause', ${tx.json({ status: 'ACTIVE', daily_budget: 350000 } as never)}, ${tx.json({ status: 'PAUSED' } as never)}, -350000,
      'Bundles lose money after discounts, logistics and ad tax even though platform ROAS looks strong.', ${tx.json({ source: 'demo rule' } as never)}, 'rule')`;
  return { campaigns: C, creatives: CRI, orders: orders.length, insights: insights.length };
}

const GROWTH_TABLES = ['alerts', 'change_proposals', 'content_items', 'knowledge_docs', 'competitor_refs', 'research_items', 'plan_items', 'plans', 'utm_links', 'tracking_checks', 'cro_items', 'experiment_variants', 'experiments',
  'production_events', 'production_tasks', 'briefs', 'influencer_deals', 'email_stats', 'seo_daily', 'page_speed', 'funnel_daily', 'demo_orders', 'order_attribution', 'insight_breakdowns', 'insights_daily', 'ads',
  'creative_versions', 'creatives', 'angles', 'hooks', 'ad_sets', 'campaigns', 'sync_runs', 'ad_accounts', 'sheet_outbox', 'sheet_rows', 'counters'];

/** Deletes every Growth record of a demo brand (refuses for a non-demo brand) and seeds again. Profit/Supply demo data is left alone. */
export async function resetGrowthDemo(tx: Tx, ctx: Ctx) {
  const [b] = await tx`select is_demo from core.brands where id = ${ctx.brandId}`;
  const [st] = await tx`select is_demo from growth.settings where brand_id = ${ctx.brandId}`;
  if (!b?.is_demo || !st?.is_demo) throw new Error('Reset is only available in a demo workspace');
  for (const t of GROWTH_TABLES) await tx.unsafe(`delete from growth.${t} where brand_id = $1`, [ctx.brandId]);
  // Profit demo postings made by the Growth seed are idempotent (keys growth-demo-*), so the re-seed does not duplicate them.
  return seedGrowthDemo(tx, ctx);
}

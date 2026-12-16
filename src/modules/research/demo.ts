/**
 * Madvert Research demo workspace for Earthly Elementals. EVERYTHING here is fictional sample data: opportunities, ratings,
 * prices, competitors, reviews, ads, suppliers, markets, studies and sign-offs. Rows are flagged is_fictional, which the
 * database only accepts in a brand flagged is_demo, and every name, URL and source says so. Never publish or present any
 * of it as verified market research. URLs use the reserved .example / example.org domains.
 *
 * Built-in teaching examples:
 *  - Shilajit Honey Sticks: a complete validation that ends APPROVED (strong score, positive base feasibility).
 *  - Shilajit Energy Bars: a complete validation REJECTED at unit economics (contribution per order is negative).
 *  - Ashwagandha Gummies: a complete validation REJECTED at compliance review (claims and registration risk).
 *  - Weak, high-risk and insufficient-evidence opportunities, a competitor price drop, a new competitor offer and a rising
 *    "spoon" complaint theme that becomes a product improvement request for Supply.
 */
import type { Tx } from '@/core/db';
import { addDaysIso } from '@/modules/growth/metrics';
import type { Ctx } from './access';
import * as op from './operations';
import { runAlerts } from './alerts';

export const DEMO_NOTICE = 'Demo workspace: every opportunity, score, price, competitor, review, ad, supplier and study here is FICTIONAL sample data. It is not market research and must never be published as such.';
const F = '(fictional)';
const KEYS = ['demand_evidence', 'demand_stability', 'competitive_intensity', 'repeat_purchase', 'sourcing_feasibility', 'differentiation', 'shipping_suitability', 'acquisition_feasibility', 'brand_fit', 'quality_risk', 'regulatory_complexity', 'working_capital'] as const;
const ratings = (v: (number | null)[]) => Object.fromEntries(KEYS.map((k, i) => [k, { value: v[i] ?? null, note: 'Demo rating (fictional)' }]).filter(([, x]) => (x as { value: number | null }).value !== null));

type Opp = { key: string; name: string; category: string; origin: (typeof op.ORIGINS)[number]; format: string; problem: string; markets: string[]; price: number; landed: number; r: (number | null)[]; evidence: number; repeat?: 'low' | 'medium' | 'high'; reg?: 'low' | 'medium' | 'high'; ship?: 'low' | 'medium' | 'high'; sku?: string };
const OPPS: Opp[] = [
  { key: 'honey', name: 'Shilajit Honey Sticks', category: 'Shilajit', origin: 'complementary', format: 'Single-serve honey sticks (15 × 10 g)', problem: 'Resin is hard to dose on the go and the taste puts some customers off.', markets: ['PK', 'AE'], price: 249900, landed: 52000, r: [4, 4, 4, 5, 4, 4, 4, 4, 5, 4, 3, 4], evidence: 4, repeat: 'high', reg: 'medium', ship: 'low' },
  { key: 'bars', name: 'Shilajit Energy Bars', category: 'Functional foods', origin: 'trend', format: 'Snack bar, 40 g', problem: 'Busy professionals want a convenient snack they trust.', markets: ['PK'], price: 39900, landed: 21000, r: [3, 2, 2, 4, 3, 3, 3, 3, 3, 2, 3, 2], evidence: 3, repeat: 'medium', reg: 'medium', ship: 'medium' },
  { key: 'ashwa', name: 'Ashwagandha Gummies', category: 'Herbal supplements', origin: 'competitor', format: 'Gummies, 60 count', problem: 'Customers ask for a daily routine product with a familiar herb.', markets: ['PK', 'AE'], price: 279900, landed: 61000, r: [4, 4, 2, 5, 3, 2, 4, 3, 4, 3, 1, 3], evidence: 4, repeat: 'high', reg: 'high', ship: 'low' },
  { key: 'morcap', name: 'Wild Moringa Capsules', category: 'Moringa', origin: 'customer_request', format: 'Capsules, 90 count', problem: 'Some customers dislike the taste of powder.', markets: ['PK'], price: 149900, landed: 38000, r: [3, 4, 3, 4, 4, 3, 5, 3, 4, 3, 3, 4], evidence: 3, repeat: 'high', reg: 'medium', ship: 'low', sku: 'FG-MOR-100' },
  { key: 'tea', name: 'Moringa Ginger Herbal Tea', category: 'Functional herbal teas', origin: 'complementary', format: 'Tea bags, 20 count', problem: 'Customers want an easy daily ritual with moringa.', markets: ['PK', 'GB'], price: 89900, landed: 24000, r: [3, 4, 3, 4, 4, 3, 4, 3, 4, 4, 4, 4], evidence: 3, repeat: 'high', reg: 'low', ship: 'low' },
  { key: 'sampler', name: 'Functional Herbal Tea Sampler', category: 'Functional herbal teas', origin: 'bundle', format: 'Gift box, 5 teas', problem: 'Gift buyers want a premium, safe-to-gift wellness box.', markets: ['PK'], price: 199900, landed: 76000, r: [2, 2, 3, 2, 3, 3, 3, 3, 4, 3, 4, 2], evidence: 2, repeat: 'low', reg: 'low', ship: 'medium' },
  { key: 'travel', name: 'Shilajit Resin Travel Pack', category: 'Shilajit', origin: 'improvement', format: '10 g travel tin with measured scoop', problem: 'Customers find the jar and spoon awkward when travelling.', markets: ['PK', 'AE', 'SA'], price: 179900, landed: 41000, r: [4, 4, 4, 5, 5, 4, 4, 4, 5, 4, 4, 5], evidence: 3, repeat: 'high', reg: 'low', ship: 'low', sku: 'FG-SHJ-030' },
  { key: 'bundle', name: 'Wellness Starter Bundle', category: 'Bundles', origin: 'bundle', format: 'Resin 10 g + Moringa 100 g + tea', problem: 'New customers do not know where to start.', markets: ['PK'], price: 349900, landed: 98000, r: [3, 3, 3, 3, 4, 3, 4, 4, 5, 4, 4, 3], evidence: 2, repeat: 'medium', reg: 'low', ship: 'medium' },
  { key: 'buck', name: 'Sea Buckthorn Juice', category: 'Functional foods', origin: 'international', format: 'Glass bottle, 500 ml', problem: 'Interest in northern-areas superfoods.', markets: ['PK'], price: 189900, landed: 92000, r: [2, 2, 3, 3, 2, 3, 1, 2, 3, 2, 3, 2], evidence: 2, repeat: 'medium', reg: 'medium', ship: 'high' },
  { key: 'lamp', name: 'Himalayan Salt Lamps', category: 'Home', origin: 'trend', format: 'Lamp, 2–3 kg', problem: 'Decor gift; weak link to our wellness range.', markets: ['US'], price: 299900, landed: 140000, r: [2, 1, 1, 1, 3, 1, 1, 2, 1, 3, 4, 2], evidence: 2, repeat: 'low', reg: 'low', ship: 'high' },
  { key: 'sugarfree', name: 'Sugar-free Shilajit Gummies', category: 'Shilajit', origin: 'customer_request', format: 'Gummies, sugar-free', problem: 'Customers watching sugar intake ask for an alternative.', markets: ['PK'], price: 319900, landed: 74000, r: [3, 3, 3, 4, 2, 3, 4, 3, 4, 2, 3, 3], evidence: 2, repeat: 'high', reg: 'medium', ship: 'low', sku: 'FG-GUM-001' },
  { key: 'blackseed', name: 'Black Seed Oil Capsules', category: 'Herbal supplements', origin: 'manual', format: 'Softgels', problem: 'Mentioned in a few support chats (unverified).', markets: ['PK'], price: 159900, landed: 45000, r: [2, null, null, 3, null, null, 4, null, 3, null, null, null], evidence: 1 },
  { key: 'saffron', name: 'Saffron Infused Honey', category: 'Functional foods', origin: 'manual', format: 'Jar, 250 g', problem: 'Premium gifting idea from a team brainstorm.', markets: ['AE'], price: 299900, landed: 120000, r: [null, null, 3, 2, null, 4, 3, null, 4, null, null, null], evidence: 0 },
  { key: 'mask', name: 'Moringa Face Mask', category: 'Cosmetics', origin: 'trend', format: 'Clay mask, 100 g', problem: 'Moringa interest in skincare.', markets: ['PK', 'AE'], price: 139900, landed: 39000, r: [3, 3, 2, 3, 3, 3, 4, 3, 2, 2, 1, 3], evidence: 2, repeat: 'medium', reg: 'high', ship: 'low' },
  { key: 'sleep', name: 'Ashwagandha Sleep Tea (UAE)', category: 'Functional herbal teas', origin: 'international', format: 'Tea bags, 20 count', problem: 'Evening routine product for the GCC.', markets: ['AE'], price: 69900, landed: 21000, r: [null, null, 3, 4, null, null, 4, null, 4, null, null, null], evidence: 1 },
];

const COMPETITORS = [
  { name: `Summit Resin Co. ${F}`, site: 'https://summit-resin.example', country: 'PK', kind: 'direct', cats: ['Shilajit'], pos: 'Premium lab-tested resin, gold jar', price: 'PKR 3,500–6,000 (fictional)', watch: true },
  { name: `Peak Vitality ${F}`, site: 'https://peak-vitality.example', country: 'PK', kind: 'direct', cats: ['Shilajit', 'Gummies'], pos: 'Discount-led, frequent sales', price: 'PKR 1,800–3,200 (fictional)', watch: true },
  { name: `Green Leaf Moringa ${F}`, site: 'https://greenleaf-moringa.example', country: 'PK', kind: 'direct', cats: ['Moringa'], pos: 'Farm-to-pouch moringa', price: 'PKR 900–1,600 (fictional)', watch: true },
  { name: `Desert Bloom Wellness ${F}`, site: 'https://desert-bloom.example', country: 'AE', kind: 'direct', cats: ['Shilajit', 'Herbal teas'], pos: 'Luxury GCC wellness gifting', price: 'AED 120–260 (fictional)', watch: true },
  { name: `Herbal Haven ${F}`, site: 'https://herbal-haven.example', country: 'PK', kind: 'indirect', cats: ['Herbal teas'], pos: 'Everyday herbal teas in supermarkets', price: 'PKR 450–900 (fictional)', watch: false },
  { name: `Nordic Gummy Lab ${F}`, site: 'https://nordic-gummy.example', country: 'GB', kind: 'aspirational', cats: ['Gummies'], pos: 'Science-styled branding, subscription model', price: 'GBP 18–30 (fictional)', watch: false },
  { name: `Royal Honey House ${F}`, site: 'https://royal-honey.example', country: 'SA', kind: 'substitute', cats: ['Honey'], pos: 'Premium honey gifts', price: 'SAR 90–300 (fictional)', watch: false },
  { name: `Daily Greens Powder ${F}`, site: 'https://daily-greens.example', country: 'US', kind: 'substitute', cats: ['Greens powders'], pos: 'All-in-one greens drink', price: 'USD 40–80 (fictional)', watch: false },
  { name: `Chitral Naturals ${F}`, site: 'https://chitral-naturals.example', country: 'PK', kind: 'direct', cats: ['Shilajit', 'Honey'], pos: 'Origin storytelling, marketplace-first', price: 'PKR 2,200–4,500 (fictional)', watch: true },
  { name: `Ashwa Essentials ${F}`, site: 'https://ashwa-essentials.example', country: 'AE', kind: 'direct', cats: ['Ashwagandha'], pos: 'Single-herb gummies', price: 'AED 80–140 (fictional)', watch: false },
] as const;

const REVIEWS: [scope: 'internal' | 'competitor', comp: number | null, sku: string | null, rating: number, days: number, text: string][] = [
  ['internal', null, 'FG-SHJ-030', 2, 3, 'The spoon is too small to take the right amount and it bends. Resin itself seems good. (fictional)'],
  ['internal', null, 'FG-SHJ-030', 2, 6, 'Hard to scoop with the spoon in winter, resin gets very hard. (fictional)'],
  ['internal', null, 'FG-SHJ-030', 2, 9, 'Spoon broke in the first week, please give a better scoop. (fictional)'],
  ['internal', null, 'FG-SHJ-030', 3, 12, 'Chamach bohat chota hai, measure karna mushkil hai. (fictional)'],
  ['internal', null, 'FG-SHJ-030', 5, 15, 'Second jar now, part of my morning routine. Jar looks premium. (fictional)'],
  ['internal', null, 'FG-SHJ-030', 4, 18, 'Asli lagta hai, lab test report bhi mil gaya. Delivery late thi. (fictional)'],
  ['internal', null, 'FG-SHJ-030', 1, 40, 'Lid was loose and the resin leaked in the box. (fictional)'],
  ['internal', null, 'FG-SHJ-030', 4, 45, 'Good quality but expensive compared to marketplace sellers. (fictional)'],
  ['internal', null, 'FG-GUM-001', 5, 4, 'Gummies taste much better than resin, easy to take at work. (fictional)'],
  ['internal', null, 'FG-GUM-001', 4, 10, 'Would reorder if there was a sugar-free option. (fictional)'],
  ['internal', null, 'FG-GUM-001', 2, 20, 'Gummies melted and stuck together after delivery in the heat. (fictional)'],
  ['internal', null, 'FG-GUM-001', 3, 33, 'Price is high for one bottle, bundle discount would help. (fictional)'],
  ['internal', null, 'FG-MOR-100', 2, 5, 'Taste is very bitter, hard to drink in water. (fictional)'],
  ['internal', null, 'FG-MOR-100', 4, 14, 'Mixing in a smoothie works. Pouch zip is weak though. (fictional)'],
  ['internal', null, 'FG-MOR-100', 3, 25, 'Smell is strong, would prefer capsules. (fictional)'],
  ['internal', null, 'FG-MOR-100', 5, 38, 'Gifted to my mother, she uses it daily in her routine. (fictional)'],
  ['internal', null, null, 2, 8, 'Customer service replied on WhatsApp quickly but the rider never called. (fictional)'],
  ['internal', null, null, 4, 22, 'Delivered in 3 days, packaging was safe. (fictional)'],
  ['competitor', 0, null, 2, 7, 'Their jar arrived cracked and the spoon is plastic and flimsy. (fictional)'],
  ['competitor', 0, null, 4, 30, 'Premium feel, but very expensive. (fictional)'],
  ['competitor', 1, null, 1, 11, 'Not sure it is genuine, no lab test shown, tastes different every time. (fictional)'],
  ['competitor', 1, null, 3, 19, 'Cheap and frequent discounts, quality is inconsistent. (fictional)'],
  ['competitor', 2, null, 2, 13, 'Moringa powder clumps and smells stale. (fictional)'],
  ['competitor', 2, null, 4, 28, 'Good price, delivery was fast. (fictional)'],
  ['competitor', 3, null, 5, 9, 'Beautiful gift box, perfect present. (fictional)'],
  ['competitor', 3, null, 2, 21, 'Too expensive for the quantity. (fictional)'],
  ['competitor', 8, null, 3, 16, 'Story is nice but the resin was hard and dry. (fictional)'],
  ['competitor', 8, null, 2, 26, 'Courier delay of 10 days, no response from support. (fictional)'],
  ['competitor', 9, null, 3, 17, 'Gummies are fine but I cannot tell any difference after a month. (fictional)'],
  ['competitor', 5, null, 5, 35, 'Subscription is convenient, reorder every month. (fictional)'],
];

const ADS: [comp: number, platform: 'meta' | 'tiktok' | 'youtube' | 'google', format: 'static' | 'video' | 'ugc_video' | 'carousel' | 'reel', hook: string, angle: string, offer: string | null, cta: string, product: string, days: number, status: 'active' | 'inactive' | 'unknown'][] = [
  [0, 'meta', 'video', 'Why we lab test every batch', 'Authenticity proof', null, 'Shop now', 'Resin 30 g', 20, 'active'],
  [0, 'meta', 'static', 'Gold jar, pure resin', 'Premium packaging', 'Free delivery', 'Shop now', 'Resin 30 g', 45, 'inactive'],
  [1, 'meta', 'carousel', 'Buy 2 get 1 free this week only', 'Value bundle', 'Buy 2 get 1', 'Order now', 'Resin + gummies', 6, 'active'],
  [1, 'tiktok', 'ugc_video', 'I tried 3 brands so you do not have to', 'Comparison', '30% off', 'Shop now', 'Gummies', 12, 'active'],
  [2, 'meta', 'reel', '3 breakfast ideas with moringa', 'Everyday nutrition habit', null, 'Learn more', 'Moringa 200 g', 18, 'active'],
  [3, 'meta', 'video', 'The gift box for someone who has everything', 'Gifting', 'Free gift wrap', 'Shop now', 'Gift set', 25, 'active'],
  [3, 'youtube', 'video', 'From the mountains to the Gulf', 'Origin storytelling', null, 'Learn more', 'Resin', 60, 'unknown'],
  [8, 'meta', 'static', 'Cash on delivery across Pakistan', 'Convenience', 'COD available', 'Order now', 'Resin 20 g', 9, 'active'],
  [9, 'tiktok', 'ugc_video', 'My evening routine in 20 seconds', 'Daily ritual', '20% off first order', 'Shop now', 'Ashwagandha gummies', 14, 'active'],
  [5, 'google', 'static', 'Gummies made by scientists?', 'Science styling', 'Subscribe and save', 'Subscribe', 'Gummies', 30, 'unknown'],
];

export async function seedResearchDemo(tx: Tx, ctx: Ctx) {
  const [b] = await tx`select is_demo from core.brands where id = ${ctx.brandId}`;
  if (!b?.is_demo) throw new Error('Research demo data can only be created in a demo brand.');
  const T = ctx.today, d = (n: number) => addDaysIso(T, -n);
  const ids: Record<string, string> = {};

  // Competitors, products, prices (with a recent price drop and a new offer for the monitors)
  const comps: string[] = [];
  for (const c of COMPETITORS) comps.push(await op.createCompetitor(tx, ctx, { name: c.name, website: c.site, country: c.country, markets: [c.country], categories: [...c.cats], kind: c.kind, positioning: c.pos, priceRange: c.price,
    audienceHypothesis: 'Hypothesis (fictional): urban 25–45 buyers looking for trusted natural products.', strengths: 'Fictional example strength', weaknesses: 'Fictional example weakness', lastResearchedOn: d(5), isFictional: true }));
  for (const id of comps.filter((_, i) => COMPETITORS[i]!.watch)) await op.setWatchlist(tx, ctx, id, true);
  const prod = (i: number, name: string, price: number, days: number, extra: Partial<{ salePriceMinor: number | null; offer: string | null; available: boolean }> = {}) =>
    op.observeProduct(tx, ctx, { competitorId: comps[i]!, name, priceMinor: price, observedOn: d(days), url: `${COMPETITORS[i]!.site}/products/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, isFictional: true, currency: ['AE'].includes(COMPETITORS[i]!.country) ? 'AED' : 'PKR', ...extra });
  await prod(0, 'Gold Resin 30 g', 549900, 60); await prod(0, 'Gold Resin 30 g', 549900, 30); await prod(0, 'Gold Resin 30 g', 469900, 4);
  await prod(1, 'Resin 20 g', 219900, 50); await prod(1, 'Resin 20 g', 219900, 5, { offer: 'Buy 2 get 1 free' }); await prod(1, 'Gummies 60', 189900, 40);
  await prod(2, 'Moringa 200 g', 119900, 45); await prod(2, 'Moringa 200 g', 129900, 8);
  await prod(3, 'Resin Gift Set', 21900, 20); await prod(8, 'Resin 20 g', 249900, 30); await prod(8, 'Shilajit Honey Jar', 199900, 3);
  await prod(9, 'Ashwagandha Gummies 60', 9900, 25);
  await op.observeNote(tx, ctx, { competitorId: comps[0]!, kind: 'messaging', summary: 'Homepage headline now leads with "third-party lab tested" (fictional observation)', url: COMPETITORS[0]!.site, observedOn: d(6), isFictional: true });
  await op.observeNote(tx, ctx, { competitorId: comps[3]!, kind: 'shipping', summary: 'Free delivery threshold lowered to AED 150 (fictional observation)', url: COMPETITORS[3]!.site, observedOn: d(10), isFictional: true });

  // Opportunities with ratings and evidence
  for (const o of OPPS) {
    ids[o.key] = await op.createOpportunity(tx, ctx, { name: o.name, category: o.category, origin: o.origin, productFormat: o.format, customerProblem: o.problem, targetMarkets: o.markets, description: `Fictional demo opportunity: ${o.name}.`,
      indicativePrices: `Fictional: competitor listings ${Math.round(o.price * 0.8 / 100)}–${Math.round(o.price * 1.2 / 100)} PKR`, expectedPrice: o.price, expectedLandedCost: o.landed, repeatPotential: o.repeat ?? null, regulatoryComplexity: o.reg ?? null,
      shippingComplexity: o.ship ?? null, confidence: o.evidence >= 3 ? 'medium' : 'low', researchedOn: o.key === 'sampler' ? d(220) : d(10), productSku: o.sku ?? null, allowSimilar: true, isFictional: true,
      differentiation: 'Fictional: origin transparency and batch lab reports.', demandSummary: o.evidence ? 'Fictional demand signals (see evidence).' : null });
    const cats = ['demand', 'competition', 'customer', 'cost'];
    for (let i = 0; i < o.evidence; i++)
      await op.addEvidence(tx, ctx, { opportunityId: ids[o.key], category: cats[i] as never, kind: i === 0 ? 'dataset' : 'website', title: `FICTIONAL ${cats[i]} evidence for ${o.name}`, url: `https://example.org/fictional/${o.key}/${cats[i]}`,
        sourceName: 'Demo source (fictional)', reliability: i === 0 ? 'third_party_estimate' : 'unverified', excerpt: 'Fictional excerpt for demonstration only.', isFictional: true });
    await op.rateOpportunity(tx, ctx, ids[o.key]!, ratings(o.r));
  }
  for (const k of ['honey', 'travel', 'morcap', 'tea', 'bundle']) await op.setShortlist(tx, ctx, ids[k]!, true);

  // Feasibility for several (base inputs; conservative and optimistic are derived)
  const base = (price: number, landed: number, cpa: number) => ({ priceMinor: price, discountBp: 500, taxBp: 1800, rawMaterialMinor: Math.round(landed * 0.6), manufacturingMinor: Math.round(landed * 0.15), packagingMinor: Math.round(landed * 0.2), inboundMinor: landed - Math.round(landed * 0.6) - Math.round(landed * 0.15) - Math.round(landed * 0.2),
    courierMinor: 25000, returnCostMinor: 25000, rtoBp: 1500, paymentFeeBp: 300, damageBp: 200, cpaMinor: cpa, fixedLaunchMinor: 1500000, moqUnits: 2000, monthlyOrders: 400, cashCycleMonths: 1 });
  const feas: [string, number][] = [['honey', 60000], ['bars', 25000], ['ashwa', 80000], ['morcap', 50000], ['tea', 30000], ['travel', 50000], ['bundle', 110000], ['buck', 70000], ['sugarfree', 90000]];
  for (const [k, cpa] of feas) { const o = OPPS.find((x) => x.key === k)!; await op.saveFeasibility(tx, ctx, ids[k]!, base(o.price, o.landed, cpa), 'FICTIONAL assumptions for the demo.', { all: 'Demo values (fictional)' }); }

  // Supplier candidates (5)
  const sup = async (name: string, kind: Parameters<typeof op.createCandidate>[2]['kind'], opp: string | null, statuses: string[], note?: string) => {
    const id = await op.createCandidate(tx, ctx, { name: `${name} ${F}`, kind, opportunityId: opp ? ids[opp] : null, country: 'PK', city: 'Lahore', website: `https://${name.toLowerCase().replace(/[^a-z]+/g, '-')}.example`, capabilities: 'Fictional capabilities for the demo.', sourceUrls: ['https://example.org/fictional/supplier-listing'], leadTimeNote: '3–4 weeks (fictional, from a demo quotation)', isFictional: true });
    for (const s of statuses) await op.moveCandidate(tx, ctx, id, s, s === 'verified' ? note ?? 'Fictional: demo documents reviewed.' : null);
    return id;
  };
  await sup('Valley Honey Packers', 'contract_manufacturer', 'honey', ['under_research', 'contacted', 'quotation_requested', 'sample_requested', 'verified', 'approved']);
  await sup('Stick Pack Solutions', 'packaging', 'honey', ['under_research', 'contacted', 'quotation_requested']);
  await sup('Snack Bar Contract Foods', 'contract_manufacturer', 'bars', ['under_research', 'contacted', 'quotation_requested', 'sample_requested', 'verified']);
  await sup('Gummy Works Private Label', 'private_label', 'ashwa', ['under_research', 'contacted', 'quotation_requested', 'sample_requested', 'verified']);
  await sup('Independent Test Lab', 'laboratory', null, ['under_research']);

  // Complete validation examples
  const answers = (yes: boolean) => Object.fromEntries(op.VALIDATION_QUESTIONS.map(([k]) => [k, { status: yes ? 'yes' : 'partial', answer: 'Fictional demo answer.' }]));
  const walk = async (k: string, to: op.Stage, extra?: () => Promise<void>) => {
    const [start] = await tx`select stage from research.opportunities where id = ${ids[k]}`;
    if (start!.stage === to) return;
    for (const s of op.STAGES.slice(op.STAGES.indexOf(start!.stage) + 1)) {
      if (s === 'customer_testing' || s === 'compliance_review') {
        const [has] = await tx`select 1 from research.evidence where opportunity_id = ${ids[k]} and category = 'customer'`;
        if (!has) await op.addEvidence(tx, ctx, { opportunityId: ids[k], category: 'customer', kind: 'survey', title: 'FICTIONAL sample test feedback (20 testers)', url: `https://example.org/fictional/${k}/sample-test`, isFictional: true });
      }
      if (s === 'approved' && extra) await extra();
      await op.moveStage(tx, ctx, { id: ids[k]!, to: s, note: 'Demo walkthrough (fictional).' });
      if (s === to) break;
    }
  };
  for (const k of ['honey', 'bars', 'ashwa']) await op.saveValidation(tx, ctx, ids[k]!, answers(k === 'honey'));
  await op.addEvidence(tx, ctx, { opportunityId: ids.honey, category: 'scientific', kind: 'study', title: 'FICTIONAL ingredient study record (not a real study)', url: 'https://example.org/fictional/study-honey', studyType: 'Fictional example', population: 'Fictional', ingredient: 'Honey (fictional record)', limitations: 'Fictional record: illustrates the required fields only.', evidenceLevel: 'ingredient', relevance: 'Ingredient-level only; says nothing about our finished product.', isFictional: true });
  const [sci] = await tx`select id from research.evidence where opportunity_id = ${ids.honey} and category = 'scientific'`;
  await op.reviewEvidence(tx, ctx, { id: sci!.id, decision: 'approved', note: 'DEMO (fictional) review: record is complete; ingredient-level only.' });
  await walk('honey', 'compliance_review');
  await op.signCompliance(tx, ctx, ids.honey!, 'DEMO (fictional) sign-off: labels, claims and PK/AE requirements reviewed for illustration only.');
  await walk('honey', 'approved');
  await walk('bars', 'unit_economics');
  await op.moveStage(tx, ctx, { id: ids.bars!, to: 'rejected', note: 'Base feasibility shows a loss per placed order at realistic CPA and RTO (fictional figures).' });
  await walk('ashwa', 'compliance_review');
  await op.addEvidence(tx, ctx, { opportunityId: ids.ashwa, category: 'regulatory', kind: 'regulation', title: 'FICTIONAL regulatory note: registration needed before sale in the target market', url: 'https://example.org/fictional/regulation-ashwa', market: 'AE', isFictional: true });
  await op.moveStage(tx, ctx, { id: ids.ashwa!, to: 'rejected', note: 'Registration and claims risk too high for now (fictional review).' });
  await walk('travel', 'competitor_analysis'); await walk('morcap', 'demand_validation'); await walk('tea', 'initial_research');
  await op.moveStage(tx, ctx, { id: ids.lamp!, to: 'rejected', note: 'Poor brand fit and heavy, fragile shipping (fictional).' });

  // Market comparisons (5) for the honey sticks
  const mk = await tx`select id, country from research.markets where brand_id = ${ctx.brandId}`;
  const mr: Record<string, Record<string, number>> = {
    PK: { demand: 4, competition: 3, price_level: 3, logistics: 5, payments: 4, regulatory: 4, advertising: 4, entry_cost: 5 }, AE: { demand: 4, competition: 3, price_level: 5, logistics: 3, payments: 4, regulatory: 2, advertising: 3, entry_cost: 3 },
    SA: { demand: 3, competition: 3, price_level: 4, logistics: 2, payments: 3, regulatory: 2, advertising: 3, entry_cost: 2 }, US: { demand: 3, competition: 1, price_level: 5, logistics: 1, payments: 5, regulatory: 2, advertising: 1, entry_cost: 1 },
    GB: { demand: 2, competition: 2, price_level: 4, logistics: 1, payments: 5, regulatory: 2, advertising: 2, entry_cost: 1 },
  };
  for (const m of mk) await op.assessMarket(tx, ctx, { opportunityId: ids.honey!, marketId: m.id, ratings: mr[m.country as string] ?? {}, scenario: 'Fictional scenario', notes: 'Fictional ratings for the demo.', isFictional: true });
  for (const m of mk) await tx`update research.markets set is_fictional = true, payment_methods = 'Fictional demo note', cod_suitability = 'Fictional demo note', sources = 'Fictional (demo)' where id = ${m.id}`;

  // Voice of customer (30), ads (10), avatars, improvement, development, a draft agent task
  for (const [scope, ci, sku, rating, days, text] of REVIEWS)
    await op.addReview(tx, ctx, { scope, sourceKind: scope === 'internal' ? 'shopify_review' : 'competitor_review', sourceName: 'Demo review set (fictional)', competitorId: ci === null ? null : comps[ci], productSku: sku, productLabel: ci === null ? null : 'Competitor product (fictional)', rating, text, observedOn: d(days), isFictional: true });
  for (const [ci, platform, format, hook, angle, offer, cta, product, days, status] of ADS)
    await op.createAdRecord(tx, ctx, { competitorId: comps[ci], advertiser: COMPETITORS[ci]!.name, platform, format, hook, angle, offer, cta, product, firstSeen: d(days), lastSeen: d(Math.max(0, days - 10)), publicStatus: status,
      adUrl: `https://example.org/fictional/ads/${ci}-${days}`, notes: 'Fictional observation. Spend and results are unknown.', isFictional: true });
  const av = await op.createAvatar(tx, ctx, { opportunityId: ids.honey, market: 'PK', name: 'Busy professional (fictional)', segment: 'Office workers 25–40 in large cities (fictional hypothesis)', problems: 'No time for routines; dislikes resin taste', desiredOutcomes: 'A simple daily ritual', motivations: 'Convenience; trusted origin', objections: 'Is it genuine?; price per stick', awarenessStage: 'solution_aware', priceSensitivity: 'medium', positioning: 'The easiest way to make Shilajit part of your day (fictional)', valueProposition: 'Pre-measured, travel-ready, lab-tested batches (fictional)', evidenceNote: 'Fictional: 20-person sample test feedback.', isFictional: true });
  await op.setAvatarStatus(tx, ctx, av, 'validated');
  await op.createAvatar(tx, ctx, { market: 'AE', name: 'Gift buyer in the Gulf (fictional)', segment: 'Premium gift shoppers (fictional hypothesis)', objections: 'Packaging must look premium', awarenessStage: 'product_aware', priceSensitivity: 'low', isFictional: true });
  await op.createAvatar(tx, ctx, { productSku: 'FG-MOR-100', market: 'PK', name: 'Home cook adding greens (fictional)', segment: 'Family cooks (fictional hypothesis)', problems: 'Bitter taste', awarenessStage: 'problem_aware', priceSensitivity: 'high', isFictional: true });
  await op.createImprovement(tx, ctx, { productSku: 'FG-SHJ-030', theme: 'spoon', title: 'Investigate a sturdier, measured resin scoop', hypothesis: 'Several recent (fictional) reviews say the spoon is too small, bends or breaks; a sturdier measured scoop may reduce complaints. To be investigated, not a confirmed defect.', requestKind: 'packaging_investigation' });
  const dev = await op.createDevProject(tx, ctx, { title: 'Shilajit Honey Sticks launch', opportunityId: ids.honey, owner: 'Product lead (demo)', dueOn: addDaysIso(T, 30), isFictional: true });
  await op.moveDevProject(tx, ctx, { id: dev, to: 'samples', checks: { spec: true, packaging: true, quotes: true, samples: true } });
  const dev2 = await op.createDevProject(tx, ctx, { title: 'Resin travel pack prototype', opportunityId: ids.travel, owner: 'Ops (demo)', dueOn: d(3), isFictional: true });
  await op.moveDevProject(tx, ctx, { id: dev2, to: 'research' });
  await op.createDevProject(tx, ctx, { title: 'Moringa capsules feasibility', opportunityId: ids.morcap, isFictional: true });
  const { createTask } = await import('./agents');
  await createTask(tx, ctx, { agent: 'competitor', objective: 'Profile the public catalogue, prices and offers of the fictional competitor Summit Resin Co. (demo brief only).', market: 'PK', maxMinutes: 10, tokenBudget: 50000, searchBudget: 5, deliverables: 'Products, prices, offers with URLs', completionCriteria: 'At least 5 products with prices' });
  await runAlerts(tx, ctx.brandId, T);
  return ids;
}

/** Deletes Research data in a demo brand only, then seeds again. */
export async function resetResearchDemo(tx: Tx, ctx: Ctx) {
  const [b] = await tx`select is_demo from core.brands where id = ${ctx.brandId}`;
  if (!b?.is_demo) throw new Error('Reset is only available in the demo workspace.');
  for (const t of ['alerts', 'handoffs', 'tasks', 'ai_usage', 'dev_events', 'dev_projects', 'improvements', 'supplier_candidates', 'market_assessments', 'avatars', 'review_observations', 'ad_records', 'page_snapshots', 'observations', 'competitor_products', 'evidence', 'feasibility', 'stage_events', 'score_runs', 'opportunities', 'competitors', 'counters'])
    await tx.unsafe(`delete from research.${t} where brand_id = $1`, [ctx.brandId]);
  return seedResearchDemo(tx, ctx);
}

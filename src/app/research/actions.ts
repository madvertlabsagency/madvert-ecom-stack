'use server';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/core/auth';
import { asUser, type Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { parseMoney } from '@/modules/profit/money';
import { researchAction, type Cap, type Ctx } from '@/modules/research/access';
import { requireResearch, friendly } from '@/modules/research/context';
import * as op from '@/modules/research/operations';
import { anthropicDeps, createTask, cancelTask, requeueTask, runQueuedTasks } from '@/modules/research/agents';
import { asSystem } from '@/core/db';
import { runAlerts } from '@/modules/research/alerts';
import { resetResearchDemo, seedResearchDemo } from '@/modules/research/demo';
import { COMPONENTS, MARKET_CRITERIA } from '@/modules/research/scoring';

type F = FormData;
const s = (f: F, k: string) => { const v = f.get(k); return v === null ? '' : String(v).trim(); };
const opt = (f: F, k: string) => s(f, k) || null;
const on = (f: F, k: string) => f.get(k) === 'on';
const list = (f: F, k: string) => s(f, k).split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
const lines = (f: F, k: string) => s(f, k).split('\n').map((x) => x.trim()).filter(Boolean);
const back = (path: string, kind: 'ok' | 'err', msg: string) => `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
const pct = (f: F, k: string) => Math.round(Number(s(f, k) || 0) * 100);

/** Runs one Research operation with the capability checked in the database; redirects back with a message. */
async function run(cap: Cap, path: string, ok: string, fn: (tx: Tx, ctx: Ctx, cur: string) => Promise<unknown>, to?: (r: unknown) => string, also?: { supply?: string; growth?: string }) {
  const staff = await requireResearch();
  let err: string | null = null, result: unknown;
  try { result = await researchAction(staff.userId, staff.brand.id, cap, (tx) => fn(tx, { brandId: staff.brand.id, userId: staff.userId, today: staff.today }, staff.settings.currency), also); }
  catch (e) { err = friendly(e); }
  revalidatePath('/research', 'layout');
  redirect(err ? back(path, 'err', err) : back(to ? to(result) : path, 'ok', ok));
}
/** Amount typed in the brand currency ("2,499") -> minor units; empty -> null. */
const money = (f: F, k: string, cur: string) => (s(f, k) ? parseMoney(s(f, k), cur) : null);

// ---------------------------------------------------------------------------
// Setup and demo
// ---------------------------------------------------------------------------
export async function initializeAction() {
  const staff = await requireResearch({ allowUninitialized: true });
  let err: string | null = null;
  try {
    await researchAction(staff.userId, staff.brand.id, 'configure', async (tx) => {
      const [b] = await tx`select is_demo, currency from core.brands where id = ${staff.brand.id}`;
      await op.initializeResearch(tx, staff.brand.id, { isDemo: b!.is_demo, currency: b!.currency });
      await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'research.initialized' });
    });
  } catch (e) { err = friendly(e); }
  redirect(err ? back('/research/setup', 'err', err) : back('/research/opportunities', 'ok', 'Madvert Research is ready. Add your first opportunity or competitor.'));
}

/**
 * Demo: when the current brand is already a demo brand (e.g. the Growth demo), Research demo data is added to it so the
 * other departments line up. Otherwise a separate demo brand is created with Profit, Supply, Growth and Research demo data.
 */
export async function createDemoAction() {
  const staff = await requireStaff();
  const brand = staff.brand;
  if (!brand || !['owner', 'admin'].includes(brand.role)) redirect(back('/research/setup', 'err', 'Only an owner or admin can create the demo workspace.'));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  let err: string | null = null, id = brand!.id;
  try {
    const [cur] = await asUser(staff.userId, (tx) => tx`select b.is_demo, (select 1 from supply.settings s where s.brand_id = b.id) as supply, (select 1 from research.settings r where r.brand_id = b.id) as research from core.brands b where b.id = ${brand!.id}`);
    if (cur?.is_demo && cur.supply && !cur.research) {
      await researchAction(staff.userId, id, 'configure', async (tx) => { await op.initializeResearch(tx, id, { isDemo: true, currency: 'PKR' }); await seedResearchDemo(tx, { brandId: id, userId: staff.userId, today }); });
    } else {
      id = randomUUID();
      await asUser(staff.userId, async (tx) => {
        await tx`insert into core.brands (id, organization_id, name, slug, currency, timezone, is_demo) values (${id}, ${brand!.organization_id}, 'Earthly Elementals — Research Demo', ${'ee-research-demo-' + id.slice(0, 6)}, 'PKR', 'Asia/Karachi', true)`;
        await tx`insert into track.notification_settings (brand_id) values (${id}) on conflict do nothing`;
        await tx`insert into track.brand_themes (brand_id) values (${id}) on conflict do nothing`;
        await audit(tx, { brandId: id, action: 'brand.created', details: { via: 'research', demo: true } });
      });
      await researchAction(staff.userId, id, 'configure', async (tx) => {
        const { initializeBrandFinance } = await import('@/modules/profit/coa');
        const { seedDemo } = await import('@/modules/supply/demo');
        const { initializeGrowth } = await import('@/modules/growth/demo');
        await initializeBrandFinance(tx, id, 'PKR');
        await seedDemo(tx, { brandId: id, userId: staff.userId, today });
        await initializeGrowth(tx, id, { isDemo: true, currency: 'PKR' });
        await op.initializeResearch(tx, id, { isDemo: true, currency: 'PKR' });
        await seedResearchDemo(tx, { brandId: id, userId: staff.userId, today });
      });
    }
  } catch (e) { err = friendly(e); }
  if (!err) (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect(err ? back('/research/setup', 'err', err) : back('/research', 'ok', 'Demo workspace ready. Everything in it is fictional sample data.'));
}
export async function resetDemoAction() {
  await run('configure', '/research/settings', 'Demo research data rebuilt', async (tx, c) => { await resetResearchDemo(tx, c); }, () => '/research');
}

// ---------------------------------------------------------------------------
// Settings, permissions, alerts
// ---------------------------------------------------------------------------
export async function settingsAction(f: F) {
  await run('configure', '/research/settings', 'Settings saved. Scores were recalculated with the new weights.', async (tx, c) => {
    // Switching profile starts from the new profile's defaults; the weight inputs shown belonged to the old one.
    const weights = s(f, 'scoringProfile') !== s(f, 'currentProfile') ? {} : Object.fromEntries(COMPONENTS.map((x) => [x.key, s(f, `w_${x.key}`)]).filter(([, v]) => v !== ''));
    const schedules = Object.fromEntries(['alerts', 'watchlist_snapshots', 'competitor_digest', 'stale_research', 'portfolio_review'].map((j) => [j, s(f, `sch_${j}`) || 'off']));
    await op.updateSettings(tx, c, {
      scoringProfile: s(f, 'scoringProfile') as never, weights, aiEnabled: on(f, 'aiEnabled'), aiBudgetCents: s(f, 'aiBudgetUsd') ? Math.round(Number(s(f, 'aiBudgetUsd')) * 100) : null,
      agentProvider: s(f, 'agentProvider') as never, maxTaskTokens: s(f, 'maxTaskTokens'), maxTaskSearches: s(f, 'maxTaskSearches'), maxTaskMinutes: s(f, 'maxTaskMinutes'), staleAfterDays: s(f, 'staleAfterDays'), schedules: schedules as never,
    });
    await op.rescoreAll(tx, c);
  });
}
export async function grantRoleAction(f: F) {
  await run('configure', '/research/settings', 'Role granted', async (tx, c) => {
    const [u] = await tx`select p.id from core.profiles p join core.organization_members m on m.user_id = p.id join core.brands b on b.organization_id = m.organization_id where b.id = ${c.brandId} and lower(p.email) = lower(${s(f, 'email')})`;
    if (!u) throw new Error('That person is not a member of this organization. Invite them from Team first.');
    await tx`insert into research.role_grants (brand_id, user_id, role, granted_by) values (${c.brandId}, ${u.id}, ${s(f, 'role')}, ${c.userId}) on conflict do nothing`;
    await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'research.role.granted', details: { role: s(f, 'role') } });
  });
}
export async function revokeRoleAction(f: F) {
  await run('configure', '/research/settings', 'Role removed', async (tx, c) => {
    await tx`delete from research.role_grants where brand_id = ${c.brandId} and user_id = ${s(f, 'userId')} and role = ${s(f, 'role')}`;
    await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'research.role.revoked', details: { role: s(f, 'role') } });
  });
}
export async function refreshAlertsAction() { await run('read', '/research/alerts', 'Alerts recalculated', (tx, c) => runAlerts(tx, c.brandId, c.today)); }
export async function setAlertStatusAction(f: F) { await run('operate', '/research/alerts', 'Alert updated', (tx, c) => op.setAlertStatus(tx, c, s(f, 'id'), s(f, 'status') === 'resolved' ? 'resolved' : 'acknowledged')); }

// ---------------------------------------------------------------------------
// Opportunities, scoring, validation, feasibility
// ---------------------------------------------------------------------------
const oppInput = (f: F, cur: string): op.OpportunityInput => ({
  name: s(f, 'name'), category: opt(f, 'category'), description: opt(f, 'description'), origin: (s(f, 'origin') || 'manual') as never, customerProblem: opt(f, 'customerProblem'), targetCustomer: opt(f, 'targetCustomer'),
  targetMarkets: list(f, 'targetMarkets'), productFormat: opt(f, 'productFormat'), indicativePrices: opt(f, 'indicativePrices'), expectedLandedCost: money(f, 'expectedLandedCost', cur), expectedPrice: money(f, 'expectedPrice', cur),
  repeatPotential: opt(f, 'repeatPotential') as never, regulatoryComplexity: opt(f, 'regulatoryComplexity') as never, shelfLifeNotes: opt(f, 'shelfLifeNotes'), shippingComplexity: opt(f, 'shippingComplexity') as never,
  qualityRisks: opt(f, 'qualityRisks'), differentiation: opt(f, 'differentiation'), demandSummary: opt(f, 'demandSummary'), competitionSummary: opt(f, 'competitionSummary'), confidence: (s(f, 'confidence') || 'low') as never,
  researchedOn: opt(f, 'researchedOn'), productSku: opt(f, 'productSku'), allowSimilar: on(f, 'allowSimilar'),
});
export async function createOpportunityAction(f: F) {
  await run('operate', '/research/opportunities', 'Opportunity added and scored', (tx, c, cur) => op.createOpportunity(tx, c, oppInput(f, cur)), (id) => `/research/opportunities/${id}`);
}
export async function updateOpportunityAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/research/opportunities/${id}`, 'Opportunity saved', (tx, c, cur) => op.updateOpportunity(tx, c, id, oppInput(f, cur)));
}
export async function rateAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/research/opportunities/${id}#score`, 'Ratings saved and score recalculated', (tx, c) =>
    op.rateOpportunity(tx, c, id, Object.fromEntries(COMPONENTS.filter((x) => !x.derived).map((x) => [x.key, { value: s(f, `r_${x.key}`), note: opt(f, `n_${x.key}`) }]))));
}
export async function shortlistAction(f: F) {
  const id = s(f, 'id');
  await run('operate', s(f, 'back') || `/research/opportunities/${id}`, s(f, 'on') === '1' ? 'Added to the shortlist' : 'Removed from the shortlist', (tx, c) => op.setShortlist(tx, c, id, s(f, 'on') === '1'));
}
export async function moveStageAction(f: F) {
  const id = s(f, 'id'), to = s(f, 'to') as op.Stage;
  await run(to === 'approved' || to === 'rejected' ? 'approve' : 'operate', s(f, 'back') || `/research/opportunities/${id}`, `Moved to ${to.replace(/_/g, ' ')}`, (tx, c) => op.moveStage(tx, c, { id, to, note: opt(f, 'note') }));
}
export async function signComplianceAction(f: F) {
  const id = s(f, 'id');
  await run('compliance', `/research/opportunities/${id}#stage`, 'Compliance review signed off', (tx, c) => op.signCompliance(tx, c, id, s(f, 'note')));
}
export async function validationAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/research/opportunities/${id}#validation`, 'Validation answers saved', (tx, c) =>
    op.saveValidation(tx, c, id, Object.fromEntries(op.VALIDATION_QUESTIONS.map(([k]) => [k, { status: s(f, `vs_${k}`) || 'unknown', answer: s(f, `va_${k}`) }]))));
}
export async function feasibilityAction(f: F) {
  const id = s(f, 'id');
  await run('finance', `/research/opportunities/${id}#feasibility`, 'Feasibility saved (base, conservative and optimistic)', (tx, c, cur) => {
    const m = (k: string) => money(f, k, cur) ?? 0;
    const sources = JSON.parse(s(f, 'sources') || '{}') as Record<string, string>;
    return op.saveFeasibility(tx, c, id, {
      priceMinor: m('price'), discountBp: pct(f, 'discountPct'), taxBp: pct(f, 'taxPct'), rawMaterialMinor: m('rawMaterial'), manufacturingMinor: m('manufacturing'), packagingMinor: m('packaging'), inboundMinor: m('inbound'),
      courierMinor: m('courier'), returnCostMinor: m('returnCost'), rtoBp: pct(f, 'rtoPct'), paymentFeeBp: pct(f, 'paymentFeePct'), damageBp: pct(f, 'damagePct'), cpaMinor: m('cpa'), fixedLaunchMinor: m('fixedLaunch'),
      moqUnits: s(f, 'moqUnits') || 0, monthlyOrders: s(f, 'monthlyOrders') || 0, cashCycleMonths: s(f, 'cashCycleMonths') || 0,
    }, opt(f, 'assumptions'), sources);
  });
}
export async function assessMarketAction(f: F) {
  const id = s(f, 'opportunityId');
  await run('operate', `/research/opportunities/${id}#markets`, 'Market assessment saved', (tx, c) =>
    op.assessMarket(tx, c, { opportunityId: id, marketId: s(f, 'marketId'), ratings: Object.fromEntries(MARKET_CRITERIA.map((m) => [m.key, s(f, `m_${m.key}`) ? Number(s(f, `m_${m.key}`)) : null])), notes: opt(f, 'notes') }));
}

// ---------------------------------------------------------------------------
// Evidence and compliance
// ---------------------------------------------------------------------------
export async function addEvidenceAction(f: F) {
  const backTo = s(f, 'back') || '/research/evidence';
  await run('operate', backTo, 'Evidence recorded', (tx, c) => op.addEvidence(tx, c, {
    opportunityId: opt(f, 'opportunityId'), competitorId: opt(f, 'competitorId'), productSku: opt(f, 'productSku'), category: s(f, 'category') as never, kind: s(f, 'kind') as never, title: s(f, 'title'), url: opt(f, 'url'),
    excerpt: opt(f, 'excerpt'), sourceName: opt(f, 'sourceName'), observedOn: opt(f, 'observedOn'), publishedOn: opt(f, 'publishedOn'), reliability: (s(f, 'reliability') || 'unverified') as never,
    studyType: opt(f, 'studyType'), population: opt(f, 'population'), ingredient: opt(f, 'ingredient'), limitations: opt(f, 'limitations'), relevance: opt(f, 'relevance'), evidenceLevel: opt(f, 'evidenceLevel') as never, market: opt(f, 'market'),
  }));
}
export async function reviewEvidenceAction(f: F) {
  await run('compliance', s(f, 'back') || '/research/evidence', 'Review recorded', (tx, c) => op.reviewEvidence(tx, c, { id: s(f, 'id'), decision: s(f, 'decision') === 'approved' ? 'approved' : 'rejected', note: s(f, 'note') }));
}

// ---------------------------------------------------------------------------
// Competitors, observations, ads
// ---------------------------------------------------------------------------
export async function createCompetitorAction(f: F) {
  await run('operate', '/research/competitors', 'Competitor added', (tx, c) => op.createCompetitor(tx, c, {
    name: s(f, 'name'), website: opt(f, 'website'), country: opt(f, 'country'), markets: list(f, 'markets'), categories: s(f, 'categories').split(',').map((x) => x.trim()).filter(Boolean), kind: (s(f, 'kind') || 'direct') as never,
    positioning: opt(f, 'positioning'), audienceHypothesis: opt(f, 'audienceHypothesis'), priceRange: opt(f, 'priceRange'), shippingTerms: opt(f, 'shippingTerms'), returnPolicy: opt(f, 'returnPolicy'),
    socialLinks: Object.fromEntries(lines(f, 'socialLinks').map((u, i) => [`link${i + 1}`, u])), trustSignals: opt(f, 'trustSignals'), claims: opt(f, 'claims'), strengths: opt(f, 'strengths'), weaknesses: opt(f, 'weaknesses'),
    differentiation: opt(f, 'differentiation'), thirdPartyEstimates: opt(f, 'thirdPartyEstimates'),
  }), (id) => `/research/competitors/${id}`);
}
export async function watchlistAction(f: F) {
  const id = s(f, 'id');
  await run('operate', s(f, 'back') || `/research/competitors/${id}`, s(f, 'on') === '1' ? 'Added to the watchlist' : 'Removed from the watchlist', (tx, c) => op.setWatchlist(tx, c, id, s(f, 'on') === '1'));
}
export async function observeProductAction(f: F) {
  const backTo = s(f, 'back') || '/research/competitors/changes';
  await run('operate', backTo, 'Observation recorded', async (tx, c, cur) => {
    const currency = (s(f, 'currency') || cur).toUpperCase();
    const r = await op.observeProduct(tx, c, { competitorId: s(f, 'competitorId'), name: s(f, 'name'), url: opt(f, 'url'), currency, priceMinor: money(f, 'price', currency), salePriceMinor: money(f, 'salePrice', currency),
      offer: opt(f, 'offer'), claims: opt(f, 'claims'), available: s(f, 'available') === '' ? null : s(f, 'available') === 'yes', observedOn: opt(f, 'observedOn') });
    return r;
  });
}
export async function observeNoteAction(f: F) {
  await run('operate', s(f, 'back') || '/research/competitors/changes', 'Observation recorded', (tx, c) =>
    op.observeNote(tx, c, { competitorId: s(f, 'competitorId'), kind: s(f, 'kind') as never, summary: s(f, 'summary'), newValue: opt(f, 'newValue'), url: opt(f, 'url'), observedOn: opt(f, 'observedOn') }));
}
export async function createAdAction(f: F) {
  await run('operate', '/research/ads', 'Advertisement recorded', (tx, c) => op.createAdRecord(tx, c, {
    competitorId: opt(f, 'competitorId'), advertiser: s(f, 'advertiser'), product: opt(f, 'product'), platform: s(f, 'platform') as never, format: opt(f, 'format') as never, hook: opt(f, 'hook'), angle: opt(f, 'angle'),
    offer: opt(f, 'offer'), cta: opt(f, 'cta'), adUrl: opt(f, 'adUrl'), landingUrl: opt(f, 'landingUrl'), firstSeen: opt(f, 'firstSeen'), lastSeen: opt(f, 'lastSeen'), publicStatus: opt(f, 'publicStatus') as never, notes: opt(f, 'notes'),
  }));
}
export async function adToGrowthAction(f: F) {
  await run('operate', '/research/ads', 'Sent to Marketing as a brief for an original creative', (tx, c) => op.sendAdToGrowth(tx, c, s(f, 'id')), undefined, { growth: 'operate' });
}

// ---------------------------------------------------------------------------
// Customer intelligence
// ---------------------------------------------------------------------------
export async function addReviewAction(f: F) {
  await run('operate', '/research/voc', 'Observation recorded (personal data masked)', async (tx, c) => {
    const id = await op.addReview(tx, c, { scope: s(f, 'scope') as never, sourceKind: s(f, 'sourceKind') as never, sourceName: opt(f, 'sourceName'), sourceUrl: opt(f, 'sourceUrl'), competitorId: opt(f, 'competitorId'),
      productSku: opt(f, 'productSku'), productLabel: opt(f, 'productLabel'), rating: opt(f, 'rating'), text: s(f, 'text'), language: (s(f, 'language') || 'en') as never, observedOn: opt(f, 'observedOn') });
    if (!id) throw new Error('This review is already recorded.');
  });
}
export async function importReviewsAction(f: F) {
  const file = f.get('file');
  const csv = file && typeof file === 'object' && 'text' in file ? await (file as File).text() : s(f, 'csv');
  await run('operate', '/research/voc', 'Reviews imported (duplicates skipped, personal data masked)', (tx, c) =>
    op.importReviews(tx, c, { csv, scope: s(f, 'scope') as never, sourceKind: s(f, 'sourceKind') as never, sourceName: opt(f, 'sourceName'), competitorId: opt(f, 'competitorId') }));
}
export async function createImprovementAction(f: F) {
  await run('operate', '/research/improvements', 'Improvement proposed for review', (tx, c) =>
    op.createImprovement(tx, c, { productSku: opt(f, 'productSku'), theme: s(f, 'theme'), title: s(f, 'title'), hypothesis: s(f, 'hypothesis'), requestKind: s(f, 'requestKind') }));
}
export async function decideImprovementAction(f: F) {
  const d = s(f, 'decision') as 'approve' | 'close' | 'confirmed' | 'not_confirmed';
  await run(d === 'approve' ? 'approve' : 'operate', '/research/improvements', d === 'approve' ? 'Approved and sent to Supply as an investigation request' : 'Improvement updated', (tx, c) => op.decideImprovement(tx, c, s(f, 'id'), d));
}
export async function answerHandoffAction(f: F) {
  await run('operate', '/research/improvements#handoffs', 'Handoff updated', (tx, c) => op.answerHandoff(tx, c, s(f, 'id'), s(f, 'status') as never, opt(f, 'note')));
}
export async function createAvatarAction(f: F) {
  await run('operate', '/research/avatars', 'Avatar saved as a hypothesis', (tx, c) => op.createAvatar(tx, c, {
    opportunityId: opt(f, 'opportunityId'), productSku: opt(f, 'productSku'), market: s(f, 'market') || 'PK', name: s(f, 'name'), segment: opt(f, 'segment'), demographics: opt(f, 'demographics'), problems: opt(f, 'problems'),
    desiredOutcomes: opt(f, 'desiredOutcomes'), motivations: opt(f, 'motivations'), objections: opt(f, 'objections'), alternatives: opt(f, 'alternatives'), trustRequirements: opt(f, 'trustRequirements'), customerLanguage: opt(f, 'customerLanguage'),
    awarenessStage: opt(f, 'awarenessStage') as never, priceSensitivity: opt(f, 'priceSensitivity') as never, positioning: opt(f, 'positioning'), valueProposition: opt(f, 'valueProposition'), evidenceNote: opt(f, 'evidenceNote'),
  }));
}
export async function avatarStatusAction(f: F) {
  await run('approve', '/research/avatars', 'Avatar status updated', (tx, c) => op.setAvatarStatus(tx, c, s(f, 'id'), s(f, 'status') as never));
}
export async function avatarToGrowthAction(f: F) {
  await run('operate', '/research/avatars', 'Sent to Marketing research', (tx, c) => op.sendAvatarToGrowth(tx, c, s(f, 'id')), undefined, { growth: 'operate' });
}

// ---------------------------------------------------------------------------
// Markets and suppliers
// ---------------------------------------------------------------------------
export async function upsertMarketAction(f: F) {
  await run('operate', '/research/markets', 'Market profile saved', (tx, c) => op.upsertMarket(tx, c, {
    country: s(f, 'country'), name: s(f, 'name'), currency: opt(f, 'currency'), paymentMethods: opt(f, 'paymentMethods'), codSuitability: opt(f, 'codSuitability'), deliveryExpectations: opt(f, 'deliveryExpectations'),
    channels: opt(f, 'channels'), advertisingNotes: opt(f, 'advertisingNotes'), localization: opt(f, 'localization'), importRequirements: opt(f, 'importRequirements'), regulatoryNotes: opt(f, 'regulatoryNotes'), risks: opt(f, 'risks'),
    customerPreferences: opt(f, 'customerPreferences'), sources: opt(f, 'sources'), lastReviewedOn: opt(f, 'lastReviewedOn'),
  }));
}
export async function createCandidateAction(f: F) {
  await run('operate', '/research/suppliers', 'Supplier candidate added', (tx, c) => op.createCandidate(tx, c, {
    opportunityId: opt(f, 'opportunityId'), name: s(f, 'name'), kind: s(f, 'kind') as never, country: opt(f, 'country'), city: opt(f, 'city'), website: opt(f, 'website'), capabilities: opt(f, 'capabilities'),
    moqNote: opt(f, 'moqNote'), leadTimeNote: opt(f, 'leadTimeNote'), certificationsClaimed: opt(f, 'certificationsClaimed'), sourceUrls: lines(f, 'sourceUrls'),
  }));
}
export async function moveCandidateAction(f: F) {
  const to = s(f, 'to');
  await run(to === 'approved' ? 'approve' : 'operate', '/research/suppliers', `Moved to ${to.replace(/_/g, ' ')}`, (tx, c) => op.moveCandidate(tx, c, s(f, 'id'), to, opt(f, 'note')));
}
export async function transferCandidateAction(f: F) {
  await run('approve', '/research/suppliers', 'Transferred to Madvert Supply', (tx, c) => op.transferCandidate(tx, c, s(f, 'id')), undefined, { supply: 'procure' });
}

// ---------------------------------------------------------------------------
// Development pipeline
// ---------------------------------------------------------------------------
export async function createDevProjectAction(f: F) {
  await run('operate', '/research/development', 'Project added to the backlog', (tx, c) => op.createDevProject(tx, c, { title: s(f, 'title'), opportunityId: opt(f, 'opportunityId'), owner: opt(f, 'owner'), dueOn: opt(f, 'dueOn') }));
}
export async function moveDevProjectAction(f: F) {
  const to = s(f, 'to');
  await run(['approved', 'pre_launch', 'launched'].includes(to) ? 'approve' : 'operate', '/research/development', `Moved to ${to.replace(/_/g, ' ')}`, (tx, c) =>
    op.moveDevProject(tx, c, { id: s(f, 'id'), to, note: opt(f, 'note'), checks: Object.fromEntries(op.DEV_CHECKS.map(([k]) => [k, on(f, `c_${k}`)])) }));
}
export async function launchPackageAction(f: F) {
  await run('approve', '/research/development', 'Launch package sent to Marketing and Supply', (tx, c) => op.sendLaunchPackage(tx, c, s(f, 'id')));
}

// ---------------------------------------------------------------------------
// Research tasks (agents)
// ---------------------------------------------------------------------------
export async function createTaskAction(f: F) {
  await run('operate', '/research/tasks', 'Research task created', (tx, c) => createTask(tx, c, {
    agent: s(f, 'agent') as never, objective: s(f, 'objective'), scope: opt(f, 'scope'), market: s(f, 'market'), allowedSources: lines(f, 'allowedSources'), deliverables: opt(f, 'deliverables'),
    completionCriteria: opt(f, 'completionCriteria'), verification: opt(f, 'verification'), opportunityId: s(f, 'opportunityId'), competitorId: s(f, 'competitorId'),
    maxMinutes: s(f, 'maxMinutes'), tokenBudget: s(f, 'tokenBudget'), searchBudget: s(f, 'searchBudget'),
  }), (id) => `/research/tasks?task=${id}`);
}
export async function cancelTaskAction(f: F) { await run('operate', '/research/tasks', 'Cancellation requested', (tx, c) => cancelTask(tx, c, s(f, 'id'))); }
export async function queueTaskAction(f: F) { await run('operate', '/research/tasks', 'Queued for the research worker', (tx, c) => requeueTask(tx, c, s(f, 'id'))); }
/**
 * Runs this brand's queued tasks for up to ~45 seconds from the page (the scheduled worker does the same daily).
 * The permission is checked first; the worker then uses short system transactions per step, as the cron job does.
 */
export async function runTasksNowAction() {
  const staff = await requireResearch();
  let err: string | null = null;
  try {
    await researchAction(staff.userId, staff.brand.id, 'operate', async () => 1);
    const deps = anthropicDeps();
    if (!deps) throw new Error('ANTHROPIC_API_KEY is not configured on the server.');
    await runQueuedTasks(asSystem, deps, 45_000, staff.brand.id);
  } catch (e) { err = friendly(e); }
  revalidatePath('/research/tasks');
  redirect(err ? back('/research/tasks', 'err', err) : back('/research/tasks', 'ok', 'Worker ran. Unfinished tasks continue on the next run.'));
}

'use server';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/core/auth';
import { asUser, type Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { parseMoney } from '@/modules/profit/money';
import { growthAction, type Cap, type Ctx } from '@/modules/growth/access';
import { requireGrowth, friendly } from '@/modules/growth/context';
import * as op from '@/modules/growth/operations';
import { initializeGrowth, resetGrowthDemo, seedGrowthDemo } from '@/modules/growth/demo';
import { runAlerts } from '@/modules/growth/alerts';
import { metaDepsFromEnv, saveMetaAccount, syncMetaAccount, verifyMetaAccount } from '@/modules/growth/providers/meta';
import { createManualAccount, importAdCsv } from '@/modules/growth/providers/csv';
import { enqueueGrowthSnapshot, syncGrowthSheet, verifyGrowthSheet } from '@/modules/growth/sheets';
import { depsFromEnv } from '@/modules/profit/sheets/google';
import { ask, MODES, type AskResult, type Mode } from '@/modules/growth/intelligence';

type F = FormData;
const s = (f: F, k: string) => { const v = f.get(k); return v === null ? '' : String(v).trim(); };
const opt = (f: F, k: string) => s(f, k) || null;
const back = (path: string, kind: 'ok' | 'err', msg: string) => `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
const lines = (f: F, k: string) => s(f, k).split('\n').map((x) => x.trim()).filter(Boolean);

/** Runs one Growth operation with the capability checked in the database; redirects back with a message. */
async function run(cap: Cap, path: string, ok: string, fn: (tx: Tx, ctx: Ctx) => Promise<unknown>, to?: (r: unknown) => string) {
  const staff = await requireGrowth();
  let err: string | null = null, result: unknown;
  try { result = await growthAction(staff.userId, staff.brand.id, cap, (tx) => fn(tx, { brandId: staff.brand.id, userId: staff.userId, today: staff.today })); }
  catch (e) { err = friendly(e); }
  revalidatePath('/marketing', 'layout');
  redirect(err ? back(path, 'err', err) : back(to ? to(result) : path, 'ok', typeof result === 'string' && ok.includes('{r}') ? ok.replace('{r}', result) : ok));
}
/** Amount typed in the brand currency ("25,000") -> minor units; empty -> null. */
const money = (f: F, k: string, cur = 'PKR') => (s(f, k) ? parseMoney(s(f, k), cur) : null);

// ---------------------------------------------------------------------------
// Setup and demo
// ---------------------------------------------------------------------------
export async function initializeAction() {
  const staff = await requireGrowth({ allowUninitialized: true });
  let err: string | null = null;
  try {
    await growthAction(staff.userId, staff.brand.id, 'configure', async (tx) => {
      const [b] = await tx`select is_demo, currency from core.brands where id = ${staff.brand.id}`;
      await initializeGrowth(tx, staff.brand.id, { isDemo: b!.is_demo, currency: b!.currency });
      await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'growth.initialized' });
    });
  } catch (e) { err = friendly(e); }
  redirect(err ? back('/marketing/setup', 'err', err) : back('/marketing/integrations', 'ok', 'Madvert Growth is ready. Connect an ad account or import a CSV to see real figures.'));
}

/**
 * Demo: when the current brand is already a demo brand with Supply set up, Growth demo data is added to it (so the
 * Supply and Profit demo figures line up). Otherwise a separate demo brand is created with Profit, Supply and Growth.
 */
export async function createDemoAction() {
  const staff = await requireStaff();
  const brand = staff.brand;
  if (!brand || !['owner', 'admin'].includes(brand.role)) redirect(back('/marketing/setup', 'err', 'Only an owner or admin can create the demo workspace.'));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  let err: string | null = null, id = brand!.id;
  try {
    const [cur] = await asUser(staff.userId, (tx) => tx`select b.is_demo, (select 1 from supply.settings s where s.brand_id = b.id) as supply, (select 1 from growth.settings g where g.brand_id = b.id) as growth from core.brands b where b.id = ${brand!.id}`);
    if (cur?.is_demo && cur.supply && !cur.growth) {
      await growthAction(staff.userId, id, 'configure', async (tx) => { await initializeGrowth(tx, id, { isDemo: true, currency: 'PKR' }); await seedGrowthDemo(tx, { brandId: id, userId: staff.userId, today }); });
    } else {
      id = randomUUID();
      await asUser(staff.userId, async (tx) => {
        await tx`insert into core.brands (id, organization_id, name, slug, currency, timezone, is_demo) values (${id}, ${brand!.organization_id}, 'Earthly Elementals — Growth Demo', ${'ee-growth-demo-' + id.slice(0, 6)}, 'PKR', 'Asia/Karachi', true)`;
        await tx`insert into track.notification_settings (brand_id) values (${id}) on conflict do nothing`;
        await tx`insert into track.brand_themes (brand_id) values (${id}) on conflict do nothing`;
        await audit(tx, { brandId: id, action: 'brand.created', details: { via: 'growth', demo: true } });
      });
      await growthAction(staff.userId, id, 'configure', async (tx) => {
        const { initializeBrandFinance } = await import('@/modules/profit/coa');
        const { seedDemo } = await import('@/modules/supply/demo');
        await initializeBrandFinance(tx, id, 'PKR');
        await seedDemo(tx, { brandId: id, userId: staff.userId, today });
        await initializeGrowth(tx, id, { isDemo: true, currency: 'PKR' });
        await seedGrowthDemo(tx, { brandId: id, userId: staff.userId, today });
        await runAlerts(tx, id, today);
      });
    }
  } catch (e) { err = friendly(e); }
  if (!err) (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect(err ? back('/marketing/setup', 'err', err) : back('/marketing', 'ok', 'Demo workspace ready. Everything in it is fictional sample data.'));
}
export async function resetDemoAction() {
  await run('configure', '/marketing/settings', 'Demo marketing data rebuilt', async (tx, c) => { await resetGrowthDemo(tx, c); await seedGrowthDemo(tx, c); await runAlerts(tx, c.brandId, c.today); }, () => '/marketing');
}
export async function refreshAlertsAction() { await run('read', '/marketing/alerts', 'Alerts recalculated', (tx, c) => runAlerts(tx, c.brandId, c.today)); }
export async function setAlertStatusAction(f: F) {
  await run('operate', '/marketing/alerts', 'Alert updated', async (tx, c) => {
    const st = s(f, 'status') === 'resolved' ? 'resolved' : 'acknowledged';
    await tx`update growth.alerts set status = ${st}, resolved_at = case when ${st} = 'resolved' then now() end, resolved_by = case when ${st} = 'resolved' then ${c.userId}::uuid end where id = ${s(f, 'id')} and brand_id = ${c.brandId}`;
  });
}

// ---------------------------------------------------------------------------
// Settings and permissions
// ---------------------------------------------------------------------------
export async function settingsAction(f: F) {
  await run('configure', '/marketing/settings', 'Settings saved', (tx, c) => op.updateSettings(tx, c, {
    adTaxBp: Math.round(Number(s(f, 'adTaxPct') || 0) * 100), paymentFeeBp: Math.round(Number(s(f, 'paymentFeePct') || 0) * 100), codFeeBp: Math.round(Number(s(f, 'codFeePct') || 0) * 100),
    courier: money(f, 'courier') ?? 0, rto: money(f, 'rto') ?? 0, packaging: money(f, 'packaging') ?? 0, damageRateBp: Math.round(Number(s(f, 'damagePct') || 0) * 100), monthlyOpex: money(f, 'monthlyOpex') ?? 0,
    targetCpa: money(f, 'targetCpa'), targetRoasBp: s(f, 'targetRoas') ? Math.round(Number(s(f, 'targetRoas')) * 10000) : null, monthlyBudget: money(f, 'monthlyBudget'), monthlyRevenueTarget: money(f, 'monthlyRevenueTarget'),
    minSpend: money(f, 'minSpend') ?? 0, minConversions: Number(s(f, 'minConversions') || 10), minDays: Number(s(f, 'minDays') || 5),
    aiEnabled: f.get('aiEnabled') === 'on', aiBudgetCents: s(f, 'aiBudgetUsd') ? Math.round(Number(s(f, 'aiBudgetUsd')) * 100) : null, aiModel: opt(f, 'aiModel'),
  }));
}
export async function emergencyStopAction(f: F) {
  const on = s(f, 'on') === '1';
  await run('approve', '/marketing/settings', on ? 'Emergency stop is on: no spend increase can be approved.' : 'Emergency stop is off', (tx, c) => op.setEmergencyStop(tx, c, on));
}
export async function grantRoleAction(f: F) {
  await run('configure', '/marketing/settings', 'Role granted', async (tx, c) => {
    const [u] = await tx`select p.id from core.profiles p join core.organization_members m on m.user_id = p.id join core.brands b on b.organization_id = m.organization_id where b.id = ${c.brandId} and lower(p.email) = lower(${s(f, 'email')})`;
    if (!u) throw new Error('That person is not a member of this organization. Invite them from Team first.');
    await tx`insert into growth.role_grants (brand_id, user_id, role, granted_by) values (${c.brandId}, ${u.id}, ${s(f, 'role')}, ${c.userId}) on conflict do nothing`;
    await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'growth.role.granted', details: { role: s(f, 'role') } });
  });
}
export async function revokeRoleAction(f: F) {
  await run('configure', '/marketing/settings', 'Role removed', (tx, c) => tx`delete from growth.role_grants where brand_id = ${c.brandId} and user_id = ${s(f, 'userId')} and role = ${s(f, 'role')}`);
}

// ---------------------------------------------------------------------------
// Creatives, briefs, production
// ---------------------------------------------------------------------------
export async function createCreativeAction(f: F) {
  const staff = await requireGrowth();
  await run('operate', '/marketing/creatives', 'Creative added', (tx, c) => op.createCreative(tx, c, {
    name: s(f, 'name'), format: s(f, 'format') as never, productSku: opt(f, 'productSku'), durationS: s(f, 'durationS') || null, aspectRatio: opt(f, 'aspectRatio'), language: (s(f, 'language') || 'en') as never,
    targetAudience: opt(f, 'targetAudience'), awarenessStage: (s(f, 'awarenessStage') || null) as never, hook: opt(f, 'hook'), hookType: opt(f, 'hookType'), angle: opt(f, 'angle'), offer: opt(f, 'offer'), cta: opt(f, 'cta'),
    creator: opt(f, 'creator'), productionCost: money(f, 'productionCost', staff.settings.currency), publishedOn: s(f, 'publishedOn') || null, assetUrl: s(f, 'assetUrl') || null, thumbnailUrl: s(f, 'thumbnailUrl') || null,
    tags: opt(f, 'tags'), collection: opt(f, 'collection'), usageRights: opt(f, 'usageRights'),
  }), (id) => `/marketing/creatives/${id}`);
}
export async function creativeVersionAction(f: F) {
  const id = s(f, 'creativeId');
  await run('operate', `/marketing/creatives/${id}`, 'New version recorded; it needs compliance review again', (tx, c) => op.addCreativeVersion(tx, c, { creativeId: id, assetUrl: s(f, 'assetUrl') || null, note: s(f, 'note') }));
}
export async function reviewCreativeAction(f: F) {
  const id = s(f, 'creativeId');
  const decision = s(f, 'decision') as 'approve' | 'reject' | 'submit';
  const checks = Object.fromEntries(op.COMPLIANCE_ITEMS.map(([k]) => [k, f.get(`c_${k}`) === 'on']));
  await run(decision === 'submit' ? 'operate' : 'approve', `/marketing/creatives/${id}`, decision === 'approve' ? 'Creative approved' : decision === 'reject' ? 'Creative rejected (kept for learning)' : 'Sent for review',
    (tx, c) => op.reviewCreative(tx, c, { creativeId: id, decision, checks, note: opt(f, 'note') }));
}
export async function linkAdAction(f: F) {
  await run('operate', `/marketing/campaigns/${s(f, 'campaignId')}`, 'Ad linked to creative', (tx, c) => op.linkAdCreative(tx, c, s(f, 'adId'), s(f, 'creativeId') || null));
}
export async function createBriefAction(f: F) {
  await run('operate', '/marketing/briefs', 'Brief created', (tx, c) => op.createBrief(tx, c, {
    title: s(f, 'title'), productSku: opt(f, 'productSku'), market: s(f, 'market') || 'PK', language: (s(f, 'language') || 'en') as never, persona: opt(f, 'persona'), awarenessStage: opt(f, 'awarenessStage'), angle: opt(f, 'angle'),
    hooks: lines(f, 'hooks'), format: opt(f, 'format'), offer: opt(f, 'offer'), cta: opt(f, 'cta'), objective: opt(f, 'objective'), script: opt(f, 'script'), shotList: lines(f, 'shotList'),
    creatorRequirements: opt(f, 'creatorRequirements'), references: lines(f, 'references'), copy: lines(f, 'copy'), source: (s(f, 'source') || 'manual') as never,
  }), (id) => `/marketing/briefs?open=${id}`);
}
export async function reviewBriefAction(f: F) {
  const d = s(f, 'decision') as 'approve' | 'reject' | 'submit';
  await run(d === 'submit' ? 'operate' : 'approve', '/marketing/briefs', `Brief ${d === 'approve' ? 'approved' : d === 'reject' ? 'rejected' : 'sent for review'}`, (tx, c) => op.reviewBrief(tx, c, s(f, 'id'), d));
}
export async function tasksFromBriefAction(f: F) {
  await run('operate', '/marketing/production', 'Production tasks created', (tx, c) => op.tasksFromBrief(tx, c, s(f, 'id')));
}
export async function createTaskAction(f: F) {
  await run('operate', '/marketing/production', 'Task added', (tx, c) => op.createTask(tx, c, { title: s(f, 'title'), stage: (s(f, 'stage') || 'idea') as never, assignee: opt(f, 'assignee'), dueOn: s(f, 'dueOn') || null, productSku: opt(f, 'productSku'), instructions: opt(f, 'instructions') }));
}
export async function moveTaskAction(f: F) {
  const stage = s(f, 'stage') as (typeof op.PIPELINE)[number];
  await run(stage === 'approved' ? 'approve' : 'operate', '/marketing/production', 'Task moved', (tx, c) => op.moveTask(tx, c, { taskId: s(f, 'id'), stage, creativeId: s(f, 'creativeId') || null, note: opt(f, 'note') }));
}

// ---------------------------------------------------------------------------
// Experiments, CRO, research, knowledge, content, plans
// ---------------------------------------------------------------------------
export async function createExperimentAction(f: F) {
  const variants = [0, 1, 2, 3].map((i) => ({ name: s(f, `v${i}`), isControl: i === 0, creativeId: s(f, `v${i}c`) || null, description: null })).filter((v) => v.name);
  const staff = await requireGrowth();
  await run('operate', '/marketing/experiments', 'Experiment created', (tx, c) => op.createExperiment(tx, c, {
    kind: s(f, 'kind') as never, testVariable: opt(f, 'testVariable'), design: (s(f, 'design') || 'controlled') as never, title: s(f, 'title'), hypothesis: s(f, 'hypothesis'), productSku: opt(f, 'productSku'),
    targetCustomer: opt(f, 'targetCustomer'), angle: opt(f, 'angle'), hook: opt(f, 'hook'), format: opt(f, 'format'), offer: opt(f, 'offer'), baseline: opt(f, 'baseline'), proposedChange: opt(f, 'proposedChange'),
    primaryMetric: s(f, 'primaryMetric') as never, guardrails: opt(f, 'guardrails'), budget: money(f, 'budget', staff.settings.currency), startOn: s(f, 'startOn') || null, endOn: s(f, 'endOn') || null,
    minConversions: Number(s(f, 'minConversions') || 30), expectedImpact: opt(f, 'expectedImpact'), variants,
  }), (id) => `/marketing/experiments/${id}`);
}
export async function variantResultsAction(f: F) {
  const staff = await requireGrowth();
  const n = (k: string) => Number(s(f, k).replace(/,/g, '') || 0);
  await run('operate', `/marketing/experiments/${s(f, 'experimentId')}`, 'Results saved', (tx, c) => op.recordVariantResults(tx, c, { variantId: s(f, 'variantId'), spend: money(f, 'spend', staff.settings.currency) ?? 0, impressions: n('impressions'), clicks: n('clicks'), sessions: n('sessions'), conversions: n('conversions'), revenue: money(f, 'revenue', staff.settings.currency) ?? 0 }));
}
export async function concludeExperimentAction(f: F) {
  const id = s(f, 'experimentId');
  await run('approve', `/marketing/experiments/${id}`, 'Experiment concluded and learning recorded', (tx, c) => op.concludeExperiment(tx, c, { experimentId: id, learning: s(f, 'learning'), decision: s(f, 'decision'), nextAction: opt(f, 'nextAction'), stop: s(f, 'stop') === '1' }));
}
export async function createCroAction(f: F) {
  const n = (k: string) => Number(s(f, k) || 3);
  await run('operate', '/marketing/cro', 'CRO item added', (tx, c) => op.createCro(tx, c, { page: s(f, 'page'), area: s(f, 'area'), title: s(f, 'title'), problem: opt(f, 'problem'), evidence: opt(f, 'evidence'), recommendation: opt(f, 'recommendation'),
    impact: n('impact'), evidenceStrength: n('evidenceStrength'), effort: n('effort'), confidence: n('confidence'), risk: n('risk') }));
}
export async function croStatusAction(f: F) {
  const st = s(f, 'status');
  await run(st === 'approved' ? 'approve' : 'operate', '/marketing/cro', st === 'approved' ? 'Approved; implementation ticket generated for the theme repository' : 'Status updated', (tx, c) => op.setCroStatus(tx, c, s(f, 'id'), st));
}
export async function createResearchAction(f: F) {
  await run('operate', '/marketing/research', 'Added as a hypothesis', (tx, c) => op.createResearch(tx, c, { productSku: opt(f, 'productSku'), market: opt(f, 'market'), kind: s(f, 'kind') as never, title: s(f, 'title'), detail: opt(f, 'detail'), evidenceSource: opt(f, 'evidenceSource'), evidenceCount: Number(s(f, 'evidenceCount') || 0) }));
}
export async function researchStatusAction(f: F) {
  await run('approve', '/marketing/research', 'Updated', (tx, c) => op.setResearchStatus(tx, c, s(f, 'id'), s(f, 'status') as never));
}
export async function createCompetitorAction(f: F) {
  await run('operate', '/marketing/research', 'Competitor observation saved', (tx, c) => op.createCompetitorRef(tx, c, { competitor: s(f, 'competitor'), website: opt(f, 'website'), adUrl: opt(f, 'adUrl'), landingUrl: opt(f, 'landingUrl'), product: opt(f, 'product'),
    price: opt(f, 'price'), offer: opt(f, 'offer'), messaging: opt(f, 'messaging'), cta: opt(f, 'cta'), positioning: opt(f, 'positioning'), format: opt(f, 'format'), observedOn: s(f, 'observedOn'), source: s(f, 'source'), notes: opt(f, 'notes') }));
}
export async function addKnowledgeAction(f: F) {
  let body = s(f, 'body');
  const file = f.get('file');
  if (file && typeof file !== 'string' && file.size) {
    if (file.size > 500_000) redirect(back('/marketing/knowledge', 'err', 'Files up to 500 KB (plain text or Markdown).'));
    if (!/\.(md|txt)$/i.test(file.name)) redirect(back('/marketing/knowledge', 'err', 'Upload a .md or .txt file.'));
    body = await file.text();
  }
  await run('operate', '/marketing/knowledge', 'Added to the knowledge base', (tx, c) => op.addKnowledge(tx, c, { title: s(f, 'title'), topic: s(f, 'topic'), kind: s(f, 'kind') as never, body, sourceRef: opt(f, 'sourceRef') }));
}
export async function createContentAction(f: F) {
  await run('operate', '/marketing/content', 'Added to the calendar', (tx, c) => op.createContent(tx, c, { channel: s(f, 'channel') as never, pillar: opt(f, 'pillar'), title: s(f, 'title'), caption: opt(f, 'caption'), publishOn: s(f, 'publishOn') || null }));
}
export async function contentStatusAction(f: F) { await run('operate', '/marketing/content', 'Updated', (tx, c) => op.setContentStatus(tx, c, s(f, 'id'), s(f, 'status'))); }
export async function createPlanAction(f: F) {
  const staff = await requireGrowth();
  const body = Object.fromEntries(op.PLAN_FIELDS.map((k) => [k, s(f, `b_${k}`)]).filter(([, v]) => v));
  await run('operate', '/marketing/plans', 'Plan created', (tx, c) => op.createPlan(tx, c, { kind: s(f, 'kind') as never, title: s(f, 'title'), periodStart: s(f, 'periodStart') || null, periodEnd: s(f, 'periodEnd') || null,
    productSku: opt(f, 'productSku'), market: opt(f, 'market'), budget: money(f, 'budget', staff.settings.currency), body }), (id) => `/marketing/plans/${id}`);
}
export async function planItemAction(f: F) {
  const id = s(f, 'planId');
  await run('operate', `/marketing/plans/${id}`, 'Task added', (tx, c) => op.addPlanItem(tx, c, { planId: id, title: s(f, 'title'), owner: opt(f, 'owner'), dueOn: s(f, 'dueOn') || null }));
}
export async function planItemStatusAction(f: F) { await run('operate', `/marketing/plans/${s(f, 'planId')}`, 'Updated', (tx, c) => op.setPlanItemStatus(tx, c, s(f, 'id'), s(f, 'status'))); }
export async function launchStageAction(f: F) {
  const id = s(f, 'planId');
  const checks = Object.fromEntries(op.LAUNCH_CHECKS.map(([k]) => [k, f.get(`c_${k}`) === 'on']));
  await run('approve', `/marketing/plans/${id}`, 'Launch stage updated', (tx, c) => op.advanceLaunch(tx, c, { planId: id, stage: s(f, 'stage') as never, checks }));
}

// ---------------------------------------------------------------------------
// Tracking, UTMs, approvals
// ---------------------------------------------------------------------------
export async function trackingCheckAction(f: F) {
  await run('operate', '/marketing/tracking', 'Check saved', (tx, c) => op.setTrackingCheck(tx, c, { key: s(f, 'key'), status: s(f, 'status'), evidence: s(f, 'evidence') }));
}
export async function utmAction(f: F) {
  await run('operate', '/marketing/tracking', 'UTM link saved', async (tx, c) => (await op.saveUtm(tx, c, { baseUrl: s(f, 'baseUrl'), source: s(f, 'source'), medium: s(f, 'medium'), campaign: s(f, 'campaign'), content: opt(f, 'content'), term: opt(f, 'term'), campaignId: opt(f, 'campaignId') })).id, () => '/marketing/tracking#utm');
}
export async function proposeAction(f: F) {
  const staff = await requireGrowth();
  const to = s(f, 'back') || '/marketing/approvals';
  await run('operate', to, 'Proposal created. Nothing changes in the ad account until a person approves and applies it.', async (tx, c) => {
    const [cur] = await tx`select a.currency from growth.campaigns x join growth.ad_accounts a on a.id = x.ad_account_id where x.id = ${s(f, 'campaignId')}`;
    return op.proposeChange(tx, c, { campaignId: s(f, 'campaignId'), kind: s(f, 'kind') as never, proposedDailyBudget: s(f, 'budget') ? parseMoney(s(f, 'budget'), (cur?.currency as string) ?? staff.settings.currency) : null, reason: s(f, 'reason'), details: opt(f, 'details') });
  });
}
export async function decideProposalAction(f: F) {
  const d = s(f, 'decision') as 'approve' | 'reject' | 'executed' | 'cancel';
  await run(d === 'cancel' ? 'operate' : 'approve', '/marketing/approvals', { approve: 'Approved. Apply it in the ad platform, then mark it applied here.', reject: 'Rejected', executed: 'Marked as applied', cancel: 'Cancelled' }[d],
    (tx, c) => op.decideProposal(tx, c, { proposalId: s(f, 'id'), decision: d, note: opt(f, 'note') }));
}

// ---------------------------------------------------------------------------
// Integrations
// ---------------------------------------------------------------------------
export async function saveMetaAction(f: F) {
  const staff = await requireGrowth();
  await run('configure', '/marketing/integrations', 'Saved. Click Verify to test it with Meta.', (tx, c) => saveMetaAccount(tx, c, { actId: s(f, 'actId'), token: s(f, 'token'),
    maxDailyBudgetMinor: s(f, 'maxDaily') ? parseMoney(s(f, 'maxDaily'), s(f, 'currency') || staff.settings.currency) : null, fxToBrand: opt(f, 'fx'), market: opt(f, 'market') }));
}
export async function verifyMetaAction(f: F) {
  const staff = await requireGrowth();
  let msg = '', ok = false;
  try {
    const r = await growthAction(staff.userId, staff.brand.id, 'configure', async (tx) => {
      const [a] = await tx`select id from growth.ad_accounts where id = ${s(f, 'id')} and brand_id = ${staff.brand.id}`;
      if (!a) throw new Error('Account not found');
      return verifyMetaAccount(tx, a.id, metaDepsFromEnv());
    });
    ok = r.ok; msg = r.ok ? `Connected: ${r.name} (${r.currency}). Set the exchange rate if it is not ${staff.settings.currency}, then sync.` : `Meta refused the request: ${r.error}`;
  } catch (e) { msg = friendly(e); }
  revalidatePath('/marketing', 'layout');
  redirect(back('/marketing/integrations', ok ? 'ok' : 'err', msg));
}
export async function syncMetaAction(f: F) {
  await run('configure', '/marketing/integrations', 'Sync finished', async (tx, c) => {
    const [a] = await tx`select id from growth.ad_accounts where id = ${s(f, 'id')} and brand_id = ${c.brandId}`;
    if (!a) throw new Error('Account not found');
    const r = await syncMetaAccount(tx, a.id, metaDepsFromEnv(), { today: c.today, days: Math.min(90, Number(s(f, 'days') || 3)) });
    if ('error' in r && r.error) throw new Error(r.error);
    if ('skipped' in r && r.skipped) throw new Error(r.skipped);
    await runAlerts(tx, c.brandId, c.today);
  });
}
export async function accountSettingsAction(f: F) {
  await run('configure', '/marketing/integrations', 'Account settings saved', async (tx, c) => {
    const [a] = await tx`select currency from growth.ad_accounts where id = ${s(f, 'id')} and brand_id = ${c.brandId}`;
    if (!a) throw new Error('Account not found');
    const fx = s(f, 'fx');
    if (fx && !/^\d+(\.\d{1,10})?$/.test(fx)) throw new Error('Exchange rate must be a plain decimal like 75.5');
    const cap = s(f, 'maxDaily') ? parseMoney(s(f, 'maxDaily'), a.currency as string) : null;
    await tx`update growth.ad_accounts set fx_to_brand = ${fx || null}, max_daily_budget_minor = ${cap}, market = ${opt(f, 'market')} where id = ${s(f, 'id')}`;
    await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'growth.account.settings', entityType: 'ad_account', entityId: s(f, 'id'), details: { fx: fx || null, cap } });
  });
}
export async function disconnectAccountAction(f: F) {
  await run('configure', '/marketing/integrations', 'Account disconnected and its token deleted. Its history stays.', async (tx, c) => {
    const [a] = await tx`update growth.ad_accounts set status = 'disabled', writes_disabled = true where id = ${s(f, 'id')} and brand_id = ${c.brandId} returning connection_id`;
    if (a?.connection_id) { await tx`delete from core.integration_secrets where owner_kind = 'connection' and owner_id = ${a.connection_id}`; await tx`update core.integration_connections set status = 'disabled' where id = ${a.connection_id}`; }
    await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'growth.account.disconnected', entityType: 'ad_account', entityId: s(f, 'id') });
  });
}
export async function manualAccountAction(f: F) {
  await run('configure', '/marketing/integrations', 'CSV account added. Import a file below.', (tx, c) => createManualAccount(tx, c, { provider: s(f, 'provider') as never, name: s(f, 'name'), currency: s(f, 'currency').toUpperCase(), fxToBrand: opt(f, 'fx'), externalId: opt(f, 'externalId') }));
}
export async function importCsvAction(f: F) {
  const file = f.get('file');
  if (!file || typeof file === 'string' || !file.size) redirect(back('/marketing/integrations#csv', 'err', 'Choose a CSV file.'));
  if (file.size > 10_000_000) redirect(back('/marketing/integrations#csv', 'err', 'Files up to 10 MB.'));
  const text = await file.text();
  let summary = '';
  await run('operate', '/marketing/integrations', 'Imported', async (tx, c) => {
    const r = await importAdCsv(tx, c, s(f, 'accountId'), text);
    summary = `${r.rows} rows, ${r.campaigns} campaigns, ${r.ads} ads${r.errors.length ? `; skipped: ${r.errors.slice(0, 3).map((e) => `line ${e.line}: ${e.message}`).join('; ')}` : ''}`;
    await runAlerts(tx, c.brandId, c.today);
    return summary;
  }, () => `/marketing/integrations?imported=${encodeURIComponent(summary)}`);
}
export async function verifySheetAction(f: F) {
  const deps = depsFromEnv();
  if (!deps) redirect(back('/marketing/integrations', 'err', 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured on the server.'));
  await run('configure', '/marketing/integrations', 'Spreadsheet verified', async (tx, c) => { const r = await verifyGrowthSheet(tx, c.brandId, s(f, 'spreadsheetId'), deps!); if (!r.ok) throw new Error(r.error); });
}
export async function syncSheetAction() {
  const deps = depsFromEnv();
  if (!deps) redirect(back('/marketing/integrations', 'err', 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured on the server.'));
  await run('configure', '/marketing/integrations', 'Sheet updated', async (tx, c) => { await enqueueGrowthSnapshot(tx, c.brandId, c.today); const r = await syncGrowthSheet(tx, c.brandId, deps!); if (r.error) throw new Error(r.error); });
}

// ---------------------------------------------------------------------------
// Madvert Intelligence
// ---------------------------------------------------------------------------
export interface AskState { result: AskResult | null; question: string; error: string | null }
export async function askAction(_prev: AskState, f: F): Promise<AskState> {
  const staff = await requireGrowth();
  const question = s(f, 'question');
  const mode = (Object.keys(MODES).includes(s(f, 'mode')) ? s(f, 'mode') : 'director') as Mode;
  if (question.length < 3) return { result: null, question, error: 'Type a question.' };
  try {
    const result = await growthAction(staff.userId, staff.brand.id, 'finance', (tx) => ask(tx, { brandId: staff.brand.id, brandName: staff.brand.name, today: staff.today, currency: staff.settings.currency, userId: staff.userId, isDemo: staff.settings.is_demo }, { question, mode }));
    return { result, question, error: null };
  } catch (e) { return { result: null, question, error: friendly(e) }; }
}

export async function importAttributionAction(f: F) {
  const file = f.get('file');
  if (!file || typeof file === 'string' || !file.size) redirect(back('/marketing/attribution', 'err', 'Choose a CSV file.'));
  const text = await file.text();
  let summary = '';
  await run('operate', '/marketing/attribution', 'Imported', async (tx, c) => {
    const { importAttributionCsv } = await import('@/modules/growth/providers/csv');
    const r = await importAttributionCsv(tx, c, text);
    summary = `${r.matched} orders attributed, ${r.unmatched} order numbers not found${r.errors.length ? `, ${r.errors.length} rows skipped` : ''}`;
    return summary;
  }, () => `/marketing/attribution?imported=${encodeURIComponent(summary)}`);
}

/**
 * Madvert Growth write operations. Every function takes a transaction opened by growthAction (capability already
 * checked) and validates its input with Zod. Nothing here talks to an advertising platform: external changes are
 * proposals that a person approves and applies (see change proposals below).
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import type { Ctx } from './access';
import { buildUtmUrl, containsPii, croScore, evaluateExperiment } from './metrics';

const opt = (n: number) => z.string().trim().max(n).optional().nullable().transform((v) => (v ? v : null));
const req = (n: number) => z.string().trim().min(1).max(n);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const minor = z.coerce.number().int().min(0).max(1e13);
const blank = (v: unknown) => (v === '' || v === undefined ? null : v);
const optMinor = z.preprocess(blank, minor.nullable()).optional().transform((v) => v ?? null);
const optDate = z.preprocess(blank, date.nullable()).optional().transform((v) => v ?? null);
const sku = z.string().trim().max(80).optional().nullable().transform((v) => (v ? v.toUpperCase() : null));
const nextCode = async (tx: Tx, brandId: string, key: string, prefix: string) => ((await tx`select growth.next_code(${brandId}, ${key}, ${prefix}) as c`)[0]!.c as string);
const log = (tx: Tx, ctx: Ctx, action: string, entityType: string, entityId: string, details: Record<string, unknown> = {}) =>
  audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, actorKind: ctx.userId ? 'user' : 'system', action: `growth.${action}`, entityType, entityId, details });

/** Guards free text that may end up in URLs, exports or AI prompts against personal data. */
function noPii(...vals: (string | null | undefined)[]) {
  for (const v of vals) if (v && containsPii(v)) throw new Error('Remove email addresses, phone numbers and other personal details from this text.');
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export const SettingsSchema = z.object({
  adTaxBp: z.coerce.number().int().min(0).max(10000), paymentFeeBp: z.coerce.number().int().min(0).max(10000), codFeeBp: z.coerce.number().int().min(0).max(10000),
  courier: minor, rto: minor, packaging: minor, damageRateBp: z.coerce.number().int().min(0).max(10000), monthlyOpex: minor,
  targetCpa: optMinor, targetRoasBp: z.union([z.literal('').transform(() => null), z.coerce.number().int().min(0).max(1000000)]).nullable().optional(), monthlyBudget: optMinor, monthlyRevenueTarget: optMinor,
  minSpend: minor, minConversions: z.coerce.number().int().min(0).max(10000), minDays: z.coerce.number().int().min(1).max(90),
  aiEnabled: z.boolean(), aiBudgetCents: optMinor, aiModel: opt(60),
});
export async function updateSettings(tx: Tx, ctx: Ctx, input: z.input<typeof SettingsSchema>) {
  const d = SettingsSchema.parse(input);
  await tx`update growth.settings set ad_tax_bp = ${d.adTaxBp}, payment_fee_bp = ${d.paymentFeeBp}, cod_fee_bp = ${d.codFeeBp}, default_courier_cost_minor = ${d.courier}, default_rto_cost_minor = ${d.rto},
    default_packaging_cost_minor = ${d.packaging}, damage_rate_bp = ${d.damageRateBp}, monthly_opex_minor = ${d.monthlyOpex}, target_cpa_minor = ${d.targetCpa}, target_roas_bp = ${d.targetRoasBp ?? null},
    monthly_ad_budget_minor = ${d.monthlyBudget}, monthly_revenue_target_minor = ${d.monthlyRevenueTarget}, min_spend_minor = ${d.minSpend}, min_conversions = ${d.minConversions}, min_days = ${d.minDays},
    ai_enabled = ${d.aiEnabled}, ai_monthly_budget_cents = ${d.aiBudgetCents}, ai_model = ${d.aiModel} where brand_id = ${ctx.brandId}`;
  await log(tx, ctx, 'settings.updated', 'settings', ctx.brandId, d as never);
}
/** Only the figures that judge an ad. Amounts are minor units of the brand currency. */
export async function setTargets(tx: Tx, ctx: Ctx, d: { targetCpaMinor: number | null; targetRoasBp: number | null; minSpendMinor: number }) {
  await tx`update growth.settings set target_cpa_minor = ${d.targetCpaMinor}, target_roas_bp = ${d.targetRoasBp}, min_spend_minor = ${d.minSpendMinor} where brand_id = ${ctx.brandId}`;
  await log(tx, ctx, 'targets.updated', 'settings', ctx.brandId, d);
}
export async function setEmergencyStop(tx: Tx, ctx: Ctx, on: boolean) {
  await tx`update growth.settings set emergency_stop = ${on}, live_writes_enabled = case when ${on} then false else live_writes_enabled end where brand_id = ${ctx.brandId}`;
  if (on) await tx`update growth.ad_accounts set writes_disabled = true where brand_id = ${ctx.brandId}`;
  await log(tx, ctx, on ? 'emergency_stop.on' : 'emergency_stop.off', 'settings', ctx.brandId);
}

// ---------------------------------------------------------------------------
// Creative library
// ---------------------------------------------------------------------------
export const COMPLIANCE_ITEMS: [string, string][] = [
  ['no_medical_claims', 'No medical, therapeutic or disease claims (treats, cures, prevents, boosts testosterone, etc.)'],
  ['no_guarantees', 'No guaranteed results or timelines'],
  ['no_before_after_health', 'No before/after health or body comparisons'],
  ['substantiated_claims', 'Every factual claim (origin, purity, testing) is backed by a document we hold'],
  ['real_testimonials_only', 'Testimonials are real, consented and unedited in meaning (no invented quotes)'],
  ['pricing_accurate', 'Price, discount and delivery terms match the store'],
  ['platform_policy', 'Meets Meta/Google/TikTok advertising policies for supplements'],
  ['creator_consent', 'Creator consent and usage rights cover paid use for the planned period'],
];
export const FORMATS = ['static', 'video', 'ugc_video', 'demo_video', 'photo', 'motion', 'carousel', 'educational', 'testimonial', 'lifestyle', 'landing_asset'] as const;
export const STAGES = ['unaware', 'problem_aware', 'solution_aware', 'product_aware', 'most_aware'] as const;
export const CreativeSchema = z.object({
  name: req(200), format: z.enum(FORMATS), productSku: sku, durationS: z.union([z.literal('').transform(() => null), z.coerce.number().int().min(0).max(3600)]).nullable().optional(),
  aspectRatio: opt(10), language: z.enum(['en', 'ur', 'roman_ur', 'ar', 'other']).default('en'), targetAudience: opt(200), awarenessStage: z.union([z.literal('').transform(() => null), z.enum(STAGES)]).nullable().optional(),
  hook: opt(400), hookType: opt(40), angle: opt(160), offer: opt(160), cta: opt(60), creator: opt(120), productionCost: optMinor, createdOn: optDate, publishedOn: optDate,
  assetUrl: z.union([z.literal('').transform(() => null), z.string().url().max(1000)]).nullable().optional(), thumbnailUrl: z.union([z.literal('').transform(() => null), z.string().url().max(1000)]).nullable().optional(),
  tags: z.string().max(400).optional().nullable().transform((v) => (v ? v.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 20) : [])), collection: opt(80), usageRights: opt(120),
});
async function hookId(tx: Tx, brandId: string, text: string | null, type: string | null, lang: string) {
  if (!text) return null;
  const [h] = await tx`insert into growth.hooks (brand_id, text, hook_type, language) values (${brandId}, ${text}, ${type}, ${lang}) on conflict (brand_id, text) do update set hook_type = coalesce(excluded.hook_type, growth.hooks.hook_type) returning id`;
  return h!.id as string;
}
async function angleId(tx: Tx, brandId: string, name: string | null, stage: string | null) {
  if (!name) return null;
  const [a] = await tx`insert into growth.angles (brand_id, name, awareness_stage) values (${brandId}, ${name}, ${stage}) on conflict (brand_id, name) do update set name = excluded.name returning id`;
  return a!.id as string;
}
export async function createCreative(tx: Tx, ctx: Ctx, input: z.input<typeof CreativeSchema>) {
  const d = CreativeSchema.parse(input);
  noPii(d.name, d.hook, d.offer, d.targetAudience);
  const code = await nextCode(tx, ctx.brandId, 'creative', 'CR');
  const [c] = await tx`insert into growth.creatives (brand_id, code, name, format, product_sku, duration_s, aspect_ratio, language, target_audience, awareness_stage, hook_id, angle_id, offer, cta, creator,
      production_cost_minor, created_on, published_on, asset_url, thumbnail_url, tags, collection, usage_rights, created_by)
    values (${ctx.brandId}, ${code}, ${d.name}, ${d.format}, ${d.productSku}, ${d.durationS ?? null}, ${d.aspectRatio}, ${d.language}, ${d.targetAudience}, ${d.awarenessStage ?? null},
      ${await hookId(tx, ctx.brandId, d.hook, d.hookType, d.language)}, ${await angleId(tx, ctx.brandId, d.angle, d.awarenessStage ?? null)}, ${d.offer}, ${d.cta}, ${d.creator}, ${d.productionCost},
      ${d.createdOn ?? ctx.today}, ${d.publishedOn}, ${d.assetUrl ?? null}, ${d.thumbnailUrl ?? null}, ${d.tags}, ${d.collection}, ${d.usageRights}, ${ctx.userId}) returning id`;
  await tx`insert into growth.creative_versions (brand_id, creative_id, version, asset_url, change_note, created_by) values (${ctx.brandId}, ${c!.id}, 1, ${d.assetUrl ?? null}, 'First version', ${ctx.userId})`;
  await log(tx, ctx, 'creative.created', 'creative', c!.id, { code });
  return c!.id as string;
}
export async function addCreativeVersion(tx: Tx, ctx: Ctx, input: { creativeId: string; assetUrl?: string | null; note: string }) {
  const d = z.object({ creativeId: z.string().uuid(), assetUrl: z.union([z.literal('').transform(() => null), z.string().url()]).nullable().optional(), note: req(300) }).parse(input);
  const [c] = await tx`update growth.creatives set current_version = current_version + 1, asset_url = coalesce(${d.assetUrl ?? null}, asset_url),
      approval_status = case when approval_status = 'approved' then 'in_review' else approval_status end where id = ${d.creativeId} and brand_id = ${ctx.brandId} returning current_version`;
  if (!c) throw new Error('Creative not found');
  await tx`insert into growth.creative_versions (brand_id, creative_id, version, asset_url, change_note, created_by) values (${ctx.brandId}, ${d.creativeId}, ${c.current_version}, ${d.assetUrl ?? null}, ${d.note}, ${ctx.userId})`;
  await log(tx, ctx, 'creative.version_added', 'creative', d.creativeId, { version: c.current_version });
}
/** Approval needs every compliance item confirmed by the reviewer. Rejection keeps the record (learning history). */
export async function reviewCreative(tx: Tx, ctx: Ctx, input: { creativeId: string; decision: 'approve' | 'reject' | 'submit'; checks: Record<string, boolean>; note?: string | null }) {
  const [c] = await tx`select approval_status from growth.creatives where id = ${input.creativeId} and brand_id = ${ctx.brandId}`;
  if (!c) throw new Error('Creative not found');
  if (input.decision === 'approve') {
    const missing = COMPLIANCE_ITEMS.filter(([k]) => !input.checks[k]);
    if (missing.length) throw new Error(`Confirm every compliance item before approving: ${missing.map((m) => m[1].split(' (')[0]).join('; ')}.`);
  }
  const status = input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : 'in_review';
  await tx`update growth.creatives set approval_status = ${status}, compliance = ${tx.json(input.checks as never)}, approved_by = ${input.decision === 'approve' ? ctx.userId : null},
    approved_at = ${input.decision === 'approve' ? new Date() : null} where id = ${input.creativeId}`;
  await log(tx, ctx, `creative.${input.decision}`, 'creative', input.creativeId, { note: input.note ?? null });
}
export async function linkAdCreative(tx: Tx, ctx: Ctx, adId: string, creativeId: string | null) {
  const [a] = await tx`update growth.ads set creative_id = ${creativeId} where id = ${adId} and brand_id = ${ctx.brandId} returning id`;
  if (!a) throw new Error('Ad not found');
  await log(tx, ctx, 'ad.creative_linked', 'ad', adId, { creativeId });
}

// ---------------------------------------------------------------------------
// Briefs and production pipeline
// ---------------------------------------------------------------------------
export const BriefSchema = z.object({
  title: req(200), productSku: sku, market: z.string().length(2).default('PK'), language: z.enum(['en', 'ur', 'roman_ur', 'ar']).default('en'), persona: opt(300), awarenessStage: opt(40), angle: opt(160),
  hooks: z.array(z.string().trim().min(1).max(300)).max(10).default([]), format: opt(40), offer: opt(160), cta: opt(60), objective: opt(400),
  script: opt(6000), shotList: z.array(z.string().max(300)).max(30).default([]), creatorRequirements: opt(600), references: z.array(z.string().max(500)).max(10).default([]),
  copy: z.array(z.string().max(600)).max(10).default([]), source: z.enum(['manual', 'template', 'ai']).default('manual'),
});
export async function createBrief(tx: Tx, ctx: Ctx, input: z.input<typeof BriefSchema>) {
  const d = BriefSchema.parse(input);
  noPii(d.title, d.script, d.persona, ...d.hooks, ...d.copy);
  const code = await nextCode(tx, ctx.brandId, 'brief', 'BR');
  const body = { script: d.script, shot_list: d.shotList, creator_requirements: d.creatorRequirements, references: d.references, copy: d.copy };
  const [b] = await tx`insert into growth.briefs (brand_id, code, title, product_sku, market, language, persona, awareness_stage, angle, hooks, format, offer, cta, objective, body, source, created_by)
    values (${ctx.brandId}, ${code}, ${d.title}, ${d.productSku}, ${d.market}, ${d.language}, ${d.persona}, ${d.awarenessStage}, ${d.angle}, ${d.hooks}, ${d.format}, ${d.offer}, ${d.cta}, ${d.objective},
      ${tx.json(body as never)}, ${d.source}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'brief.created', 'brief', b!.id, { code, source: d.source });
  return b!.id as string;
}

/** Full edit of a brief, used by Madvert Analytics. `plan` holds the creative framework fields without a column here. */
export async function saveBriefPlan(tx: Tx, ctx: Ctx, id: string, input: z.input<typeof BriefSchema> & { plan: object }) {
  const { plan, ...rest } = input, d = BriefSchema.parse(rest);
  noPii(d.title, d.script, d.persona, ...d.hooks, ...d.copy, JSON.stringify({ ...plan, links: undefined, due: undefined, inspiration: undefined }));
  const body = { script: d.script, shot_list: d.shotList, creator_requirements: d.creatorRequirements, references: d.references, copy: d.copy, plan };
  const [b] = await tx`update growth.briefs set title = ${d.title}, language = ${d.language}, persona = ${d.persona}, awareness_stage = ${d.awarenessStage}, angle = ${d.angle}, hooks = ${d.hooks}, format = ${d.format}, offer = ${d.offer}, cta = ${d.cta}, objective = ${d.objective},
      body = ${tx.json(body as never)}, approved_by = null, approved_at = null, status = case when status = 'in_production' then status else 'draft' end where id = ${id} and brand_id = ${ctx.brandId} returning code`;
  if (!b) throw new Error('Brief not found');
  await log(tx, ctx, 'brief.saved', 'brief', id, { code: b.code });
}

/** Deterministic brief from what the brand already knows: winning hooks/angles, objections and FAQs (no AI needed). */
export async function templateBrief(tx: Tx, brandId: string, f: { productSku: string | null; format: string; objective: string }) {
  const s = f.productSku?.toUpperCase() ?? null;
  const objections = await tx`select title from growth.research_items where brand_id = ${brandId} and kind in ('objection', 'faq') and (${s}::text is null or product_sku is null or product_sku = ${s}) order by status = 'validated' desc, evidence_count desc limit 3`;
  const personas = await tx`select title, status from growth.research_items where brand_id = ${brandId} and kind = 'persona' and (${s}::text is null or product_sku = ${s}) order by status = 'validated' desc limit 1`;
  const hooks = await tx`select h.text, sum(i.spend_brand_minor)::float8 / nullif(sum(i.purchases), 0) as cpp from growth.creatives c join growth.hooks h on h.id = c.hook_id
      join growth.ads a on a.creative_id = c.id join growth.insights_daily i on i.entity_id = a.id and i.level = 'ad'
     where c.brand_id = ${brandId} and (${s}::text is null or c.product_sku = ${s}) and c.approval_status = 'approved' group by h.text having sum(i.purchases) >= 10 order by 2 limit 3`;
  const angle = await tx`select an.name from growth.creatives c join growth.angles an on an.id = c.angle_id where c.brand_id = ${brandId} and (${s}::text is null or c.product_sku = ${s}) group by an.name order by count(*) desc limit 1`;
  const p = personas[0];
  return {
    title: `${s ?? 'Brand'}: ${f.format.replace('_', ' ')} brief`, productSku: s, persona: p ? `${p.title}${p.status === 'validated' ? '' : ' (hypothesis, not yet validated)'}` : null,
    angle: (angle[0]?.name as string) ?? null, format: f.format, objective: f.objective, cta: 'Shop now',
    hooks: hooks.length ? hooks.map((h) => `Variation of: ${h.text}`) : ['Write 3 hooks that answer the top objection in the first 3 seconds'],
    script: ['0-3 s: hook that names the viewer’s situation or objection.', `3-10 s: show the product${objections[0] ? `; answer "${objections[0].title}" with something we can prove` : ''}.`,
      '10-20 s: one routine moment (how it is used, as on the label).', 'Last 3 s: offer and CTA. No health claims, no guarantees.'].join('\n'),
    shotList: ['Hook shot (face or hands, natural light)', 'Product close-up with label readable', 'Use moment', 'Packshot with offer'],
    creatorRequirements: 'Comfortable on camera; speaks the target language naturally; signs usage-rights consent before filming.',
    references: [], copy: objections.map((o) => `Address: ${o.title}`),
  };
}
export async function reviewBrief(tx: Tx, ctx: Ctx, briefId: string, decision: 'approve' | 'reject' | 'submit') {
  const status = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'in_review';
  const [b] = await tx`update growth.briefs set status = ${status}, approved_by = ${decision === 'approve' ? ctx.userId : null}, approved_at = ${decision === 'approve' ? new Date() : null}
    where id = ${briefId} and brand_id = ${ctx.brandId} returning id`;
  if (!b) throw new Error('Brief not found');
  await log(tx, ctx, `brief.${decision}`, 'brief', briefId);
}
/** Creates one production task per hook of an approved brief (idempotent per brief). */
export async function tasksFromBrief(tx: Tx, ctx: Ctx, briefId: string) {
  const [b] = await tx`select * from growth.briefs where id = ${briefId} and brand_id = ${ctx.brandId}`;
  if (!b) throw new Error('Brief not found');
  if (b.status !== 'approved' && b.status !== 'in_production') throw new Error('Approve the brief before creating production tasks.');
  const [has] = await tx`select count(*)::int as n from growth.production_tasks where brief_id = ${briefId}`;
  if (has!.n) return 0;
  const hooks = (b.hooks as string[]).length ? (b.hooks as string[]) : [b.title as string];
  for (const [i, h] of hooks.entries()) await createTask(tx, ctx, { title: `${b.code} hook ${i + 1}: ${h}`.slice(0, 200), stage: 'brief', briefId, productSku: b.product_sku, dueOn: addDays(ctx.today, 7 + i * 2), instructions: (b.body as { script?: string }).script ?? null });
  await tx`update growth.briefs set status = 'in_production' where id = ${briefId}`;
  return hooks.length;
}
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const PIPELINE = ['idea', 'research', 'brief', 'script', 'design_recording', 'editing', 'review', 'approved', 'ready_to_test', 'live', 'analyzed'] as const;
export const TaskSchema = z.object({ title: req(200), stage: z.enum(PIPELINE).default('idea'), briefId: z.string().uuid().optional().nullable(), creativeId: z.string().uuid().optional().nullable(), campaignId: z.string().uuid().optional().nullable(),
  assignee: opt(120), dueOn: optDate, productSku: sku, budget: optMinor, instructions: opt(4000), requiredAssets: opt(1000) });
export async function createTask(tx: Tx, ctx: Ctx, input: z.input<typeof TaskSchema>) {
  const d = TaskSchema.parse(input);
  const [t] = await tx`insert into growth.production_tasks (brand_id, title, stage, brief_id, creative_id, campaign_id, assignee, due_on, product_sku, budget_minor, instructions, required_assets, created_by)
    values (${ctx.brandId}, ${d.title}, ${d.stage}, ${d.briefId ?? null}, ${d.creativeId ?? null}, ${d.campaignId ?? null}, ${d.assignee}, ${d.dueOn}, ${d.productSku}, ${d.budget}, ${d.instructions}, ${d.requiredAssets}, ${ctx.userId}) returning id`;
  await tx`insert into growth.production_events (brand_id, task_id, to_stage, note, user_id) values (${ctx.brandId}, ${t!.id}, ${d.stage}, 'Created', ${ctx.userId})`;
  return t!.id as string;
}
/** Moving to 'approved' needs the 'approve' capability (checked by the caller) and, with a linked creative, an approved creative. */
export async function moveTask(tx: Tx, ctx: Ctx, input: { taskId: string; stage: (typeof PIPELINE)[number]; note?: string | null; creativeId?: string | null }) {
  const [t] = await tx`select stage, creative_id from growth.production_tasks where id = ${input.taskId} and brand_id = ${ctx.brandId} for update`;
  if (!t) throw new Error('Task not found');
  const creative = input.creativeId ?? t.creative_id;
  if (['ready_to_test', 'live'].includes(input.stage) && creative) {
    const [c] = await tx`select approval_status from growth.creatives where id = ${creative}`;
    if (c?.approval_status !== 'approved') throw new Error('The linked creative must pass compliance review before it can go to testing or live.');
  }
  await tx`update growth.production_tasks set stage = ${input.stage}, creative_id = ${creative} where id = ${input.taskId}`;
  await tx`insert into growth.production_events (brand_id, task_id, from_stage, to_stage, note, user_id) values (${ctx.brandId}, ${input.taskId}, ${t.stage}, ${input.stage}, ${input.note ?? null}, ${ctx.userId})`;
}

// ---------------------------------------------------------------------------
// Experiments (creative tests and growth experiments)
// ---------------------------------------------------------------------------
export const ExperimentSchema = z.object({
  kind: z.enum(['creative', 'landing_page', 'pricing', 'bundle', 'shipping_offer', 'checkout', 'email', 'influencer', 'positioning', 'offer']), testVariable: opt(40),
  design: z.enum(['controlled', 'observational']).default('controlled'), title: req(200), hypothesis: req(1000), productSku: sku, targetCustomer: opt(200), awarenessStage: opt(40), angle: opt(160), hook: opt(300),
  format: opt(40), offer: opt(160), baseline: opt(500), proposedChange: opt(500), primaryMetric: z.enum(['ctr', 'cvr', 'cpa', 'roas', 'aov', 'contribution', 'hook_rate']), guardrails: opt(500),
  budget: optMinor, startOn: optDate, endOn: optDate, minConversions: z.coerce.number().int().min(1).max(100000).default(30), expectedImpact: opt(500),
  variants: z.array(z.object({ name: req(120), isControl: z.boolean().default(false), creativeId: z.string().uuid().optional().nullable(), description: opt(400) })).max(10).default([]),
});
export async function createExperiment(tx: Tx, ctx: Ctx, input: z.input<typeof ExperimentSchema>) {
  const d = ExperimentSchema.parse(input);
  if (d.variants.length && d.variants.filter((v) => v.isControl).length !== 1) throw new Error('Mark exactly one variant as the control.');
  const code = await nextCode(tx, ctx.brandId, 'experiment', 'EX');
  const [e] = await tx`insert into growth.experiments (brand_id, code, kind, test_variable, design, title, hypothesis, product_sku, target_customer, awareness_stage, angle, hook, format, offer, baseline, proposed_change,
      primary_metric, guardrails, budget_minor, start_on, end_on, min_conversions_per_variant, expected_impact, created_by)
    values (${ctx.brandId}, ${code}, ${d.kind}, ${d.testVariable}, ${d.design}, ${d.title}, ${d.hypothesis}, ${d.productSku}, ${d.targetCustomer}, ${d.awarenessStage}, ${d.angle}, ${d.hook}, ${d.format}, ${d.offer},
      ${d.baseline}, ${d.proposedChange}, ${d.primaryMetric}, ${d.guardrails}, ${d.budget}, ${d.startOn}, ${d.endOn}, ${d.minConversions}, ${d.expectedImpact}, ${ctx.userId}) returning id`;
  for (const v of d.variants) await tx`insert into growth.experiment_variants (brand_id, experiment_id, name, is_control, creative_id, description) values (${ctx.brandId}, ${e!.id}, ${v.name}, ${v.isControl}, ${v.creativeId ?? null}, ${v.description})`;
  await log(tx, ctx, 'experiment.created', 'experiment', e!.id, { code });
  return e!.id as string;
}
export async function recordVariantResults(tx: Tx, ctx: Ctx, input: { variantId: string; spend: number; impressions: number; clicks: number; sessions: number; conversions: number; revenue: number }) {
  const d = z.object({ variantId: z.string().uuid(), spend: minor, impressions: minor, clicks: minor, sessions: minor, conversions: minor, revenue: minor }).parse(input);
  if (d.clicks > d.impressions && d.impressions > 0) throw new Error('Clicks cannot exceed impressions.');
  const [v] = await tx`update growth.experiment_variants set spend_minor = ${d.spend}, impressions = ${d.impressions}, clicks = ${d.clicks}, sessions = ${d.sessions}, conversions = ${d.conversions}, revenue_minor = ${d.revenue}
    where id = ${d.variantId} and brand_id = ${ctx.brandId} returning experiment_id`;
  if (!v) throw new Error('Variant not found');
  await tx`update growth.experiments set status = 'running' where id = ${v.experiment_id} and status = 'planned'`;
}
/** Results come from the statistics, not from the person's wish: "winner" is only possible when the test says so. */
export async function concludeExperiment(tx: Tx, ctx: Ctx, input: { experimentId: string; learning: string; decision: string; nextAction?: string | null; stop?: boolean }) {
  const [e] = await tx`select * from growth.experiments where id = ${input.experimentId} and brand_id = ${ctx.brandId} for update`;
  if (!e) throw new Error('Experiment not found');
  const vs = await tx`select id, name, is_control, impressions::float8, clicks::float8, sessions::float8, conversions::float8, spend_minor::float8 as spend, revenue_minor::float8 as revenue from growth.experiment_variants where experiment_id = ${e.id}`;
  const ev = vs.length >= 2 ? evaluateExperiment(vs.map((v) => ({ id: v.id, name: v.name, isControl: v.is_control, impressions: v.impressions, clicks: v.clicks, sessions: v.sessions, conversions: v.conversions, spend: v.spend, revenue: v.revenue })),
    { metric: e.primary_metric, minConversions: e.min_conversions_per_variant, confidence: Number(e.confidence_required), design: e.design }) : { result: 'inconclusive' as const, summary: 'No variant results recorded.' };
  await tx`update growth.experiments set status = ${input.stop ? 'stopped' : 'completed'}, result = ${ev.result}, winner_variant_id = ${'winnerId' in ev ? (ev.winnerId as string) : null},
    learning = ${`${input.learning}\n\nStatistics: ${ev.summary}`}, decision = ${input.decision}, next_action = ${input.nextAction ?? null} where id = ${e.id}`;
  await log(tx, ctx, 'experiment.concluded', 'experiment', e.id as string, { result: ev.result });
  return ev;
}

// ---------------------------------------------------------------------------
// CRO
// ---------------------------------------------------------------------------
export const CroSchema = z.object({ page: req(300), area: req(40), title: req(200), problem: opt(1000), evidence: opt(1000), recommendation: opt(2000),
  impact: z.coerce.number().int().min(1).max(5), evidenceStrength: z.coerce.number().int().min(1).max(5), effort: z.coerce.number().int().min(1).max(5), confidence: z.coerce.number().int().min(1).max(5), risk: z.coerce.number().int().min(1).max(5),
  source: z.enum(['manual', 'rule', 'ai']).default('manual') });
export async function createCro(tx: Tx, ctx: Ctx, input: z.input<typeof CroSchema>) {
  const d = CroSchema.parse(input);
  noPii(d.title, d.problem, d.evidence, d.recommendation);
  const code = await nextCode(tx, ctx.brandId, 'cro', 'CRO');
  const [c] = await tx`insert into growth.cro_items (brand_id, code, page, area, title, problem, evidence, recommendation, impact, evidence_strength, effort, confidence, risk, source, created_by)
    values (${ctx.brandId}, ${code}, ${d.page}, ${d.area}, ${d.title}, ${d.problem}, ${d.evidence}, ${d.recommendation}, ${d.impact}, ${d.evidenceStrength}, ${d.effort}, ${d.confidence}, ${d.risk}, ${d.source}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'cro.created', 'cro', c!.id, { code });
  return c!.id as string;
}
/** Implementation brief for the theme repository. Always targets a feature branch and an unpublished theme. */
export function croTicket(c: { code: string; page: string; area: string; title: string; problem: string | null; evidence: string | null; recommendation: string | null; impact: number; evidence_strength: number; effort: number; confidence: number; risk: number }) {
  return [`# ${c.code}: ${c.title}`, '', `Page: ${c.page}  ·  Area: ${c.area}  ·  Priority score: ${croScore({ impact: c.impact, evidence: c.evidence_strength, confidence: c.confidence, effort: c.effort, risk: c.risk })}/100`, '',
    '## Problem', c.problem ?? '-', '', '## Evidence', c.evidence ?? '-', '', '## Change requested', c.recommendation ?? '-', '',
    '## How to ship it (Earthly Elementals theme)', '- Work on a feature branch of the theme repository; never push to main (main deploys to the live store).',
    '- Preview on an unpublished theme; attach mobile and desktop screenshots.', '- No customer data in Liquid, JS or assets; no new third-party scripts without review.',
    '- Measure: compare the funnel step this targets for 14 days before and after (or run it as an A/B test if traffic allows).', '- A person approves the publish.'].join('\n');
}
export async function setCroStatus(tx: Tx, ctx: Ctx, id: string, status: string) {
  const s = z.enum(['proposed', 'approved', 'in_development', 'testing', 'done', 'rejected']).parse(status);
  const [c] = await tx`select * from growth.cro_items where id = ${id} and brand_id = ${ctx.brandId}`;
  if (!c) throw new Error('Not found');
  await tx`update growth.cro_items set status = ${s}, ticket = case when ${s} = 'approved' and ticket is null then ${croTicket(c as never)} else ticket end where id = ${id}`;
  await log(tx, ctx, 'cro.status', 'cro', id, { status: s });
}

// ---------------------------------------------------------------------------
// Research, competitors, knowledge base, content calendar, plans
// ---------------------------------------------------------------------------
export const ResearchSchema = z.object({ productSku: sku, market: opt(2), kind: z.enum(['persona', 'problem', 'desired_outcome', 'motivation', 'objection', 'faq', 'customer_language', 'buying_trigger', 'alternative', 'trust_requirement', 'price_sensitivity']),
  title: req(300), detail: opt(3000), evidenceSource: opt(300), evidenceCount: z.coerce.number().int().min(0).max(1e6).default(0), source: z.enum(['manual', 'import', 'ai']).default('manual') });
export async function createResearch(tx: Tx, ctx: Ctx, input: z.input<typeof ResearchSchema>) {
  const d = ResearchSchema.parse(input);
  noPii(d.title, d.detail, d.evidenceSource);
  // AI-derived personas and themes always start as hypotheses; a person validates them.
  const [r] = await tx`insert into growth.research_items (brand_id, product_sku, market, kind, title, detail, evidence_source, evidence_count, status, source, created_by)
    values (${ctx.brandId}, ${d.productSku}, ${d.market}, ${d.kind}, ${d.title}, ${d.detail}, ${d.evidenceSource}, ${d.evidenceCount}, 'hypothesis', ${d.source}, ${ctx.userId}) returning id`;
  return r!.id as string;
}
export async function setResearchStatus(tx: Tx, ctx: Ctx, id: string, status: 'hypothesis' | 'validated' | 'rejected') {
  await tx`update growth.research_items set status = ${status} where id = ${id} and brand_id = ${ctx.brandId}`;
  await log(tx, ctx, 'research.status', 'research', id, { status });
}
export const CompetitorSchema = z.object({ competitor: req(160), website: opt(300), adUrl: opt(600), landingUrl: opt(600), product: opt(160), price: opt(60), offer: opt(200), messaging: opt(600), cta: opt(60),
  positioning: opt(300), format: opt(60), observedOn: date, source: req(160), notes: opt(1000) });
export async function createCompetitorRef(tx: Tx, ctx: Ctx, input: z.input<typeof CompetitorSchema>) {
  const d = CompetitorSchema.parse(input);
  const [r] = await tx`insert into growth.competitor_refs (brand_id, competitor, website, ad_url, landing_url, product, price, offer, messaging, cta, positioning, format, observed_on, source, notes, created_by)
    values (${ctx.brandId}, ${d.competitor}, ${d.website}, ${d.adUrl}, ${d.landingUrl}, ${d.product}, ${d.price}, ${d.offer}, ${d.messaging}, ${d.cta}, ${d.positioning}, ${d.format}, ${d.observedOn}, ${d.source}, ${d.notes}, ${ctx.userId}) returning id`;
  return r!.id as string;
}
export const KnowledgeSchema = z.object({ title: req(200), topic: req(80), kind: z.enum(['general_principle', 'founder_framework', 'sop', 'course_note', 'case_study', 'validated_learning']), body: req(100_000), sourceRef: opt(500) });
/** Exact duplicates (same text) are refused; a changed document with the same title becomes a new version. */
export async function addKnowledge(tx: Tx, ctx: Ctx, input: z.input<typeof KnowledgeSchema>) {
  const d = KnowledgeSchema.parse(input);
  const hash = createHash('sha256').update(d.body.replace(/\s+/g, ' ').trim()).digest('hex');
  const [dup] = await tx`select title from growth.knowledge_docs where brand_id = ${ctx.brandId} and content_hash = ${hash}`;
  if (dup) throw new Error(`This document is already in the knowledge base as "${dup.title}".`);
  const [prev] = await tx`select max(version) as v from growth.knowledge_docs where brand_id = ${ctx.brandId} and lower(title) = lower(${d.title})`;
  const [k] = await tx`insert into growth.knowledge_docs (brand_id, title, topic, kind, body, source_ref, version, content_hash, created_by)
    values (${ctx.brandId}, ${d.title}, ${d.topic}, ${d.kind}, ${d.body}, ${d.sourceRef}, ${(prev?.v ?? 0) + 1}, ${hash}, ${ctx.userId}) returning id`;
  return k!.id as string;
}
export async function searchKnowledge(tx: Tx, brandId: string, q: string, limit = 5) {
  return tx`select id, title, topic, kind, version, source_ref, ts_headline('english', body, plainto_tsquery('english', ${q}), 'MaxWords=40, MinWords=15') as snippet,
      ts_rank(to_tsvector('english', title || ' ' || body), plainto_tsquery('english', ${q})) as rank
    from growth.knowledge_docs where brand_id = ${brandId} and to_tsvector('english', title || ' ' || body) @@ plainto_tsquery('english', ${q}) order by rank desc limit ${limit}`;
}
export const ContentSchema = z.object({ channel: z.enum(['instagram', 'facebook', 'tiktok', 'youtube', 'blog', 'email', 'other']), pillar: opt(80), title: req(200), caption: opt(2200), publishOn: optDate });
export async function createContent(tx: Tx, ctx: Ctx, input: z.input<typeof ContentSchema>) {
  const d = ContentSchema.parse(input);
  const [c] = await tx`insert into growth.content_items (brand_id, channel, pillar, title, caption, publish_on, created_by) values (${ctx.brandId}, ${d.channel}, ${d.pillar}, ${d.title}, ${d.caption}, ${d.publishOn}, ${ctx.userId}) returning id`;
  return c!.id as string;
}
export async function setContentStatus(tx: Tx, ctx: Ctx, id: string, status: string) {
  await tx`update growth.content_items set status = ${z.enum(['idea', 'scripting', 'production', 'scheduled', 'published', 'cancelled']).parse(status)} where id = ${id} and brand_id = ${ctx.brandId}`;
}
export const PLAN_FIELDS = ['objective', 'product', 'audience', 'positioning', 'offer', 'channels', 'creative', 'acquisition', 'conversion', 'retention', 'inventory', 'budget', 'outcomes', 'measurement', 'owners'] as const;
export const LAUNCH_STAGES = ['research', 'validation', 'positioning', 'offer', 'pricing', 'creative', 'landing_page', 'tracking', 'pre_launch', 'launch', 'optimization', 'scale'] as const;
export const LAUNCH_CHECKS: [string, string][] = [['stock', 'Product available in Supply (not on quality hold)'], ['packaging', 'Packaging ready'], ['compliance_docs', 'Compliance documentation held (no claims beyond it)'],
  ['photography', 'Product photography'], ['ugc', 'UGC content ready'], ['ad_strategy', 'Advertising strategy'], ['testing_plan', 'Creative testing plan'], ['landing_page', 'Website / landing page ready (unpublished theme reviewed)'],
  ['tracking', 'Tracking verified (Pixel, CAPI, GA4, UTMs)'], ['email', 'Email flows'], ['influencers', 'Influencer plan'], ['budget', 'Budget approved'], ['forecast', 'Forecast and targets set']];
export const PlanSchema = z.object({ kind: z.enum(['annual', 'quarterly', 'monthly', 'weekly', 'launch', 'market_entry', 'seasonal', 'campaign']), title: req(200), periodStart: optDate, periodEnd: optDate, productSku: sku, market: opt(2),
  budget: optMinor, body: z.record(z.string(), z.string().max(3000)).default({}), source: z.enum(['manual', 'template', 'ai']).default('manual') });
export async function createPlan(tx: Tx, ctx: Ctx, input: z.input<typeof PlanSchema>) {
  const d = PlanSchema.parse(input);
  const [p] = await tx`insert into growth.plans (brand_id, kind, title, period_start, period_end, product_sku, market, budget_minor, body, source, launch_stage, created_by)
    values (${ctx.brandId}, ${d.kind}, ${d.title}, ${d.periodStart}, ${d.periodEnd}, ${d.productSku}, ${d.market}, ${d.budget}, ${tx.json(d.body as never)}, ${d.source}, ${d.kind === 'launch' ? 'research' : null}, ${ctx.userId}) returning id`;
  await log(tx, ctx, 'plan.created', 'plan', p!.id, { kind: d.kind });
  return p!.id as string;
}
export async function addPlanItem(tx: Tx, ctx: Ctx, input: { planId: string; title: string; owner?: string | null; dueOn?: string | null }) {
  const d = z.object({ planId: z.string().uuid(), title: req(200), owner: opt(120), dueOn: optDate }).parse(input);
  await tx`insert into growth.plan_items (brand_id, plan_id, title, owner, due_on) select ${ctx.brandId}, id, ${d.title}, ${d.owner}, ${d.dueOn} from growth.plans where id = ${d.planId} and brand_id = ${ctx.brandId}`;
}
export async function setPlanItemStatus(tx: Tx, ctx: Ctx, id: string, status: string) {
  await tx`update growth.plan_items set status = ${z.enum(['todo', 'doing', 'done', 'blocked']).parse(status)} where id = ${id} and brand_id = ${ctx.brandId}`;
}
/** Launch stage can only move to 'launch' or later when Supply has sellable stock and the checklist is complete. */
export async function advanceLaunch(tx: Tx, ctx: Ctx, input: { planId: string; stage: (typeof LAUNCH_STAGES)[number]; checks: Record<string, boolean> }) {
  const [p] = await tx`select * from growth.plans where id = ${input.planId} and brand_id = ${ctx.brandId} and kind = 'launch'`;
  if (!p) throw new Error('Launch plan not found');
  const idx = LAUNCH_STAGES.indexOf(input.stage);
  if (idx >= LAUNCH_STAGES.indexOf('launch')) {
    const missing = LAUNCH_CHECKS.filter(([k]) => !input.checks[k]).map(([, l]) => l);
    if (missing.length) throw new Error(`Not ready to launch. Missing: ${missing.join('; ')}.`);
    if (p.product_sku) {
      const [st] = await tx`select coalesce(sum(b.quantity), 0)::float8 as q from supply.balances b join supply.items i on i.id = b.item_id where b.brand_id = ${ctx.brandId} and upper(i.sku) = ${p.product_sku} and b.bucket = 'available'`;
      if (!st || st.q <= 0) throw new Error('Madvert Supply shows no available (released) stock for this product. Launching is blocked.');
    }
  }
  await tx`update growth.plans set launch_stage = ${input.stage}, readiness = ${tx.json(input.checks as never)} where id = ${input.planId}`;
  await log(tx, ctx, 'launch.stage', 'plan', input.planId, { stage: input.stage });
}

// ---------------------------------------------------------------------------
// Tracking health and UTM links
// ---------------------------------------------------------------------------
export async function setTrackingCheck(tx: Tx, ctx: Ctx, input: { key: string; status: string; evidence: string }) {
  const d = z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/), status: z.enum(['not_checked', 'passed', 'warning', 'failed', 'not_applicable']), evidence: z.string().trim().max(2000) }).parse(input);
  if (d.status === 'passed' && d.evidence.length < 10) throw new Error('Describe the evidence (what you checked and what you saw) before marking a check as passed.');
  noPii(d.evidence);
  await tx`insert into growth.tracking_checks (brand_id, key, status, evidence, checked_by, checked_at) values (${ctx.brandId}, ${d.key}, ${d.status}, ${d.evidence}, ${ctx.userId}, now())
    on conflict (brand_id, key) do update set status = excluded.status, evidence = excluded.evidence, checked_by = excluded.checked_by, checked_at = excluded.checked_at`;
}
export async function saveUtm(tx: Tx, ctx: Ctx, input: { baseUrl: string; source: string; medium: string; campaign: string; content?: string | null; term?: string | null; campaignId?: string | null }) {
  const url = buildUtmUrl(input);
  const u = new URL(url);
  const [r] = await tx`insert into growth.utm_links (brand_id, base_url, utm_source, utm_medium, utm_campaign, utm_content, utm_term, full_url, campaign_id, created_by)
    values (${ctx.brandId}, ${input.baseUrl}, ${u.searchParams.get('utm_source')}, ${u.searchParams.get('utm_medium')}, ${u.searchParams.get('utm_campaign')}, ${u.searchParams.get('utm_content')}, ${u.searchParams.get('utm_term')}, ${url}, ${input.campaignId || null}, ${ctx.userId}) returning id`;
  if (input.campaignId) await tx`update growth.campaigns set utm_campaign = ${u.searchParams.get('utm_campaign')} where id = ${input.campaignId} and brand_id = ${ctx.brandId}`;
  return { id: r!.id as string, url };
}

// ---------------------------------------------------------------------------
// Change proposals: nothing is executed automatically
// ---------------------------------------------------------------------------
export const ProposalSchema = z.object({ campaignId: z.string().uuid(), kind: z.enum(['budget_change', 'pause', 'duplicate', 'creative_replacement', 'draft_campaign', 'draft_ad_set', 'draft_ad', 'negative_keyword']),
  proposedDailyBudget: optMinor, reason: req(1000), details: opt(2000), source: z.enum(['manual', 'rule', 'ai']).default('manual') });
export async function proposeChange(tx: Tx, ctx: Ctx, input: z.input<typeof ProposalSchema>) {
  const d = ProposalSchema.parse(input);
  const [c] = await tx`select c.id, c.status, c.daily_budget_minor::bigint as budget, c.name, a.id as account_id, a.max_daily_budget_minor::bigint as cap, a.currency from growth.campaigns c join growth.ad_accounts a on a.id = c.ad_account_id
    where c.id = ${d.campaignId} and c.brand_id = ${ctx.brandId}`;
  if (!c) throw new Error('Campaign not found');
  const current = { status: c.status, daily_budget: c.budget === null ? null : Number(c.budget) };
  let proposed: Record<string, unknown> = { note: d.details };
  let exposure = 0;
  if (d.kind === 'budget_change') {
    if (d.proposedDailyBudget === null) throw new Error('Enter the proposed daily budget.');
    if (c.cap !== null && d.proposedDailyBudget > Number(c.cap)) throw new Error(`Above this account's maximum daily budget (${Number(c.cap) / 100} ${c.currency}). Raise the cap in Integrations first.`);
    proposed = { daily_budget: d.proposedDailyBudget, note: d.details };
    exposure = d.proposedDailyBudget - (current.daily_budget ?? 0);
  } else if (d.kind === 'pause') { proposed = { status: 'PAUSED', note: d.details }; exposure = -(current.daily_budget ?? 0); }
  else if (d.kind === 'duplicate') { proposed = { duplicate_of: c.name, daily_budget: d.proposedDailyBudget, note: d.details }; exposure = d.proposedDailyBudget ?? current.daily_budget ?? 0; }
  const [p] = await tx`insert into growth.change_proposals (brand_id, ad_account_id, campaign_id, kind, current_config, proposed_config, daily_exposure_change_minor, reason, proposed_by, source)
    values (${ctx.brandId}, ${c.account_id}, ${c.id}, ${d.kind}, ${tx.json(current as never)}, ${tx.json(proposed as never)}, ${exposure}, ${d.reason}, ${ctx.userId}, ${d.source}) returning id`;
  await log(tx, ctx, 'proposal.created', 'change_proposal', p!.id, { kind: d.kind, exposure });
  return p!.id as string;
}
/**
 * Approval records a person's decision. Live execution is not wired to any platform in this build (and is off by
 * default even when it is): an approved change is applied by a person in Ads Manager, then marked executed here.
 */
export async function decideProposal(tx: Tx, ctx: Ctx, input: { proposalId: string; decision: 'approve' | 'reject' | 'executed' | 'cancel'; note?: string | null }) {
  const [p] = await tx`select p.*, s.emergency_stop from growth.change_proposals p join growth.settings s on s.brand_id = p.brand_id where p.id = ${input.proposalId} and p.brand_id = ${ctx.brandId} for update`;
  if (!p) throw new Error('Proposal not found');
  if (!ctx.userId) throw new Error('Only a person can decide on a change.');
  if (input.decision === 'approve' || input.decision === 'reject') {
    if (p.status !== 'pending') throw new Error('This proposal has already been decided.');
    if (input.decision === 'approve' && p.emergency_stop && Number(p.daily_exposure_change_minor) > 0) throw new Error('Emergency stop is on: spend increases cannot be approved.');
    await tx`update growth.change_proposals set status = ${input.decision === 'approve' ? 'approved' : 'rejected'}, decided_by = ${ctx.userId}, decided_at = now(), decision_note = ${input.note ?? null} where id = ${p.id}`;
  } else if (input.decision === 'executed') {
    if (p.status !== 'approved') throw new Error('Only an approved change can be marked as applied.');
    await tx`update growth.change_proposals set status = 'executed', executed_at = now(), execution_result = ${input.note ?? 'Applied manually in the ad platform'} where id = ${p.id}`;
    if (p.kind === 'budget_change') await tx`update growth.campaigns set daily_budget_minor = ${(p.proposed_config as { daily_budget: number }).daily_budget} where id = ${p.campaign_id}`;
    if (p.kind === 'pause') await tx`update growth.campaigns set status = 'PAUSED' where id = ${p.campaign_id}`;
  } else {
    if (p.status !== 'pending' && p.status !== 'approved') throw new Error('Cannot cancel this proposal.');
    await tx`update growth.change_proposals set status = 'cancelled', decided_by = ${ctx.userId}, decided_at = now(), decision_note = ${input.note ?? null} where id = ${p.id}`;
  }
  await log(tx, ctx, `proposal.${input.decision}`, 'change_proposal', p.id as string, { note: input.note ?? null });
}

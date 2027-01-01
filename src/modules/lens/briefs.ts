/**
 * Creative briefs and production. Growth owns the two tables (growth.briefs, growth.production_tasks); this app writes
 * them through Growth's service functions, so both apps show the same brief. The fields of the creative framework that
 * Growth has no column for live in `body.plan`.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { createBrief, createTask, moveTask, PIPELINE, reviewBrief, saveBriefPlan, COMPLIANCE_ITEMS } from '@/modules/growth/operations';
import { claimFlags } from '@/modules/research/text';
import type { Ctx } from './access';
import { ANGLE_OPTIONS, draftAd, FORMATS, kitFor, overlap } from './playbook';
import { AWARENESS, nice, type Awareness } from './rules';

const t = (n: number) => z.string().trim().max(n).default('');
const lines = (n: number, len: number) => z.string().default('').transform((v) => v.split('\n').map((x) => x.trim().slice(0, len)).filter(Boolean).slice(0, n));
export const BriefForm = z.object({
  title: z.string().trim().min(2, 'Give the brief a title.').max(200), product: t(120), market: t(60), customer: t(300), awareness: z.enum(Object.keys(AWARENESS) as [Awareness, ...Awareness[]]), insight: t(600), angle: t(60), concept: t(1000), hypothesis: t(1000),
  format: t(40), language: z.enum(['roman_ur', 'en', 'ur']), seconds: z.coerce.number().int().min(0).max(600).default(30), count: z.coerce.number().int().min(1, 'Plan at least one ad.').max(50).default(3), due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default(''), owner: t(80),
  hooks: lines(10, 300), visualHooks: lines(10, 300), script: t(6000), scenes: lines(40, 600), proof: t(600), objection: t(600), offer: t(160), cta: t(60), model: t(200), style: t(1500), footage: lines(30, 200), primary: t(4000), headlines: lines(10, 120),
  why: t(1000), testing: t(600), metrics: t(600), prompts: t(3000), links: lines(10, 600),
});
export type BriefFormIn = z.input<typeof BriefForm>;
export interface Plan { product: string; market: string; customer: string; insight: string; concept: string; hypothesis: string; seconds: number; count: number; due: string; owner: string; visualHooks: string[]; scenes: string[]; proof: string; objection: string; model: string; style: string; footage: string[]; headlines: string[]; primary: string; why: string; testing: string; metrics: string; prompts: string; links: string[]; inspiration: string | null }

const safeLink = (l: string) => { try { const u = new URL(l); return u.protocol === 'https:'; } catch { return false; } };
function split(input: BriefFormIn, inspiration: string | null) {
  const d = BriefForm.parse(input), bad = d.links.find((l) => !safeLink(l));
  if (bad) throw new Error('Inspiration links must start with https://');
  const plan: Plan = { product: d.product, market: d.market, customer: d.customer, insight: d.insight, concept: d.concept, hypothesis: d.hypothesis, seconds: d.seconds, count: d.count, due: d.due, owner: d.owner, visualHooks: d.visualHooks, scenes: d.scenes, proof: d.proof, objection: d.objection, model: d.model, style: d.style, footage: d.footage, headlines: d.headlines, primary: d.primary, why: d.why, testing: d.testing, metrics: d.metrics, prompts: d.prompts, links: d.links, inspiration };
  return { d, plan };
}
const cols = (d: z.output<typeof BriefForm>) => ({ title: d.title, language: d.language, persona: d.customer.slice(0, 300) || null, awarenessStage: d.awareness, angle: d.angle || null, hooks: d.hooks, format: d.format || null, offer: d.offer || null, cta: d.cta || null, objective: (d.hypothesis || d.concept).slice(0, 400) || null, script: d.script || null, creatorRequirements: d.model.slice(0, 600) || null, shotList: d.scenes.map((x) => x.slice(0, 300)).slice(0, 30), references: d.links.map((x) => x.slice(0, 500)), copy: d.primary ? [d.primary.slice(0, 600)] : [] });

export async function newBrief(tx: Tx, c: Ctx, input: BriefFormIn, inspiration: string | null = null) {
  const { d, plan } = split(input, inspiration);
  const id = await createBrief(tx, c, { ...cols(d), source: 'template' });
  await saveBriefPlan(tx, c, id, { ...cols(d), plan });
  return id;
}
/** An approved brief that is edited goes back to draft, so nobody films something that was never approved. */
export async function editBrief(tx: Tx, c: Ctx, id: string, input: BriefFormIn) {
  const [b] = await tx`select body->'plan'->>'inspiration' as insp from growth.briefs where id = ${id} and brand_id = ${c.brandId}`;
  if (!b) throw new Error('Brief not found.');
  const { d, plan } = split(input, b.insp);
  await saveBriefPlan(tx, c, id, { ...cols(d), plan });
}

/** A first draft in our own words. With `adId`, the other ad gives only its pattern; its text stays a reference. */
export async function draftBrief(tx: Tx, c: Ctx, i: { adId?: string | null; product: string; angle?: string; awareness?: string; format: string; lang: string; seconds: number; offer: string; cta: string; count: number }) {
  let inspiration: string | null = null, angle = i.angle ?? 'other', awareness = (i.awareness ?? 'problem_aware') as Awareness, links: string[] = [], note = '';
  if (i.adId) {
    const [a] = await tx`select a.id, a.external_id, a.angle, a.hook, a.format, k.name from lens.competitor_ads a join lens.competitors k on k.id = a.competitor_id where a.id = ${i.adId} and a.brand_id = ${c.brandId}`;
    if (!a) throw new Error('Ad not found.');
    inspiration = a.id; links = [`https://www.facebook.com/ads/library/?id=${a.external_id}`]; note = ` Inspired by the pattern of a public ${a.name} ad (${nice(a.hook).toLowerCase()} hook). Do not copy its words, pictures or claims.`;
    if (!i.angle) angle = a.angle;
  }
  if (!ANGLE_OPTIONS.includes(angle)) angle = 'other';
  if (!(awareness in AWARENESS)) awareness = 'problem_aware';
  const lang = i.lang === 'en' ? 'en' : 'roman_ur', format = i.format in FORMATS ? i.format : 'ugc_video', seconds = Math.min(120, Math.max(15, i.seconds || 30)), kit = kitFor(angle);
  const x = draftAd({ product: i.product.trim(), angle, awareness, format, lang, seconds, offer: i.offer, cta: i.cta });
  return newBrief(tx, c, { title: `${i.product.trim() || 'New product'}: ${x.title}`.slice(0, 200), product: i.product, market: '', customer: x.customer, awareness, insight: x.insight, angle, concept: x.concept, hypothesis: x.hypothesis, format, language: lang, seconds: x.scenes.length ? seconds : 0, count: i.count, due: '', owner: '',
    hooks: x.hooks.map((h) => h.voice).join('\n'), visualHooks: x.hooks.map((h) => `${h.visual} | On screen: ${h.text}`).join('\n'), script: x.script, scenes: x.scenes.map((s) => `${s.from}-${s.to}s ${s.part}: ${s.visual} | On screen: ${s.text}`).join('\n'), proof: x.proof, objection: `${kit.objection[lang]} ${kit.answer[lang]}`, offer: i.offer, cta: i.cta || (lang === 'en' ? 'Tap the link to order' : 'Link par tap karein'),
    model: x.model, style: x.style, footage: x.footage.join('\n'), primary: x.primary.join('\n\n---\n\n'), headlines: x.headlines.join('\n'), why: x.why + note, testing: x.testing, metrics: x.metrics, prompts: '', links: links.join('\n') }, inspiration);
}

/** What a reviewer should see before approving: open brackets, risky wording and closeness to the reference. */
export async function briefChecks(tx: Tx, brandId: string, b: { script: string; text: string; inspiration: string | null }) {
  const out: string[] = [], open = [...new Set(b.text.match(/\[[A-Z][A-Z ]{2,}\]/g) ?? [])], flags = claimFlags(b.text);
  if (open.length) out.push(`Fill in ${open.join(', ')} with facts from your brand.`);
  if (flags.length) out.push(`Health or promise wording found: ${flags.join(', ')}. Remove it or get it checked.`);
  if (b.inspiration) {
    const [a] = await tx`select body, transcript from lens.competitor_ads where id = ${b.inspiration} and brand_id = ${brandId}`;
    const ref = `${a?.body ?? ''} ${((a?.transcript ?? []) as { t: string }[]).map((s) => s.t).join(' ')}`, o = overlap(b.script, ref);
    if (o > 0.12) out.push(`${Math.round(o * 100)}% of the script repeats the other brand’s wording. Write it in your own words.`);
  }
  return out;
}
export async function decideBrief(tx: Tx, c: Ctx, id: string, decision: 'approve' | 'reject' | 'submit', checks: string[]) {
  if (decision === 'approve') {
    const missing = COMPLIANCE_ITEMS.filter(([k]) => !checks.includes(k));
    if (missing.length) throw new Error(`Tick every check before approving. Missing: ${missing.map((m) => m[1].split(' (')[0]).join('; ')}.`);
  }
  await reviewBrief(tx, c, id, decision);
}
/** One card per ad to make. Hooks are spread over the cards, so each version tests one opening. */
export async function startProduction(tx: Tx, c: Ctx, id: string) {
  const [b] = await tx`select code, title, hooks, status, body, product_sku from growth.briefs where id = ${id} and brand_id = ${c.brandId} for update`;
  if (!b) throw new Error('Brief not found.');
  if (b.status !== 'approved' && b.status !== 'in_production') throw new Error('Approve the brief first.');
  const plan = (b.body as { plan?: Plan }).plan, n = plan?.count ?? 1, hooks = b.hooks as string[];
  const [have] = await tx`select count(*)::int as n from growth.production_tasks where brief_id = ${id}`;
  for (let i = have!.n as number; i < n; i++) await createTask(tx, c, { title: `${b.code} ad ${i + 1}: ${hooks.length ? hooks[i % hooks.length] : b.title}`.slice(0, 200), stage: 'script', briefId: id, productSku: b.product_sku, dueOn: plan?.due || null, assignee: plan?.owner || null, instructions: (b.body as { script?: string }).script ?? null });
  await tx`update growth.briefs set status = 'in_production' where id = ${id}`;
  return Math.max(n - (have!.n as number), 0);
}
export const STAGE_LABEL: Record<(typeof PIPELINE)[number], string> = { idea: 'Idea', research: 'Research', brief: 'Brief', script: 'Script', design_recording: 'Recording', editing: 'Editing', review: 'Review', approved: 'Approved', ready_to_test: 'Ready to test', live: 'Live', analyzed: 'Results read' };
export async function updateTask(tx: Tx, c: Ctx, i: { id: string; stage: string; assignee: string; due: string }) {
  const stage = z.enum(PIPELINE).parse(i.stage), due = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).parse(i.due);
  const [x] = await tx`update growth.production_tasks set assignee = ${i.assignee.trim().slice(0, 120) || null}, due_on = ${due || null}, updated_at = now() where id = ${i.id} and brand_id = ${c.brandId} returning stage`;
  if (!x) throw new Error('Work item not found.');
  if (x.stage !== stage) await moveTask(tx, c, { taskId: i.id, stage });
}

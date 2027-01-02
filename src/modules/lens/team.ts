/**
 * People and projects. A person added here gets this app and the chosen projects only (lens.members); every other
 * department keeps saying no. Invites are single-use links: the token is stored hashed, travels in the URL fragment,
 * and the person chooses their own password.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { newToken, sha256 } from '@/core/crypto';
import { initializeGrowth } from '@/modules/growth/demo';
import { ensureDefaultRules } from '@/modules/track/automations/engine';
import type { Ctx } from './access';

export const LEVELS = { client: ['Client', 'Sees reports, boards and briefs. Changes nothing.'], creator: ['Team member', 'Also writes briefs, moves work, saves boards and contacts creators.'], manager: ['Manager', 'Also approves briefs, connects ad accounts and sets targets.'], owner: ['Company owner', 'Runs the whole account of this company, and adds its people.'] } as const;
export type Level = keyof typeof LEVELS;
const level = z.enum(['client', 'creator', 'manager', 'owner']);
const email = z.string().trim().toLowerCase().email('Type a valid email.').max(200);
const password = z.string().min(10, 'Use at least 10 characters for the password.').max(72, 'Use at most 72 characters.');
/** Only the agency hands out or changes the owner role. */
const noOwner = (agency: boolean, ...l: string[]) => { if (!agency && l.includes('owner')) throw new Error('Only your agency can change the company owner.'); };

export const InviteSchema = z.object({ email, name: z.string().trim().max(120).default(''), level, seeMoney: z.boolean(), brandIds: z.array(z.string().uuid()).min(1, 'Choose at least one project.').max(50) });
/** `allowed` holds the projects the inviter administers; the caller works that out with lens.can(…, 'people'). */
export async function createInvite(tx: Tx, c: Ctx, allowed: string[], input: z.input<typeof InviteSchema>, agency = true) {
  const d = InviteSchema.parse(input); noOwner(agency, d.level);
  if (d.brandIds.some((b) => !allowed.includes(b))) throw new Error('You can only share projects you manage.');
  const token = newToken();
  await tx`update lens.invites set revoked_at = now() where email = ${d.email} and created_by = ${c.userId} and accepted_at is null and revoked_at is null`;
  await tx`insert into lens.invites (brand_ids, email, full_name, level, see_money, token_hash, expires_at, created_by) values (${d.brandIds}, ${d.email}, ${d.name || null}, ${d.level}, ${d.seeMoney}, ${sha256(token)}, now() + interval '7 days', ${c.userId})`;
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.invite.created', entityType: 'lens', details: { level: d.level, projects: d.brandIds.length, money: d.seeMoney } });
  return token;
}
export async function revokeInvite(tx: Tx, c: Ctx, id: string) { await tx`update lens.invites set revoked_at = now() where id = ${id} and ${c.brandId} = any(brand_ids) and accepted_at is null`; }

export async function inviteByToken(tx: Tx, token: string) {
  if (!/^[\w-]{40,60}$/.test(token)) return null;
  const [i] = await tx`select i.*, (select array_agg(name order by name) from core.brands where id = any(i.brand_ids)) as projects, exists (select 1 from auth.users u where lower(u.email) = i.email) as has_account
    from lens.invites i where token_hash = ${sha256(token)} and accepted_at is null and revoked_at is null and expires_at > now()`;
  return i ?? null;
}
/** A new sign-in with a password. The address must not have an account yet. */
async function createLogin(tx: Tx, mail: string, pass: string, name: string) {
  const pw = password.parse(pass), userId = randomUUID();
  await tx`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, confirmation_token, recovery_token, email_change_token_new, email_change, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', ${userId}, 'authenticated', 'authenticated', ${mail}, extensions.crypt(${pw}, extensions.gen_salt('bf', 10)), now(), '', '', '', '', ${tx.json({ provider: 'email', providers: ['email'] })}, ${tx.json({ name: name })}, now(), now())`;
  await tx`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values (${userId}, ${userId}, ${tx.json({ sub: userId, email: mail, email_verified: true })}, 'email', now(), now(), now())`;
  return userId;
}
/**
 * Accepts an invite. A new person gets an account with the password they typed. An address that already has an account
 * is only given access: its password is never touched, and the signed-in user must be that same person.
 */
export async function acceptInvite(tx: Tx, token: string, o: { password?: string; signedInEmail?: string | null }) {
  const i = await inviteByToken(tx, token);
  if (!i) throw new Error('This invite link is used or too old. Ask for a new one.');
  await tx`select id from lens.invites where id = ${i.id} for update`;
  let userId: string;
  const [u] = await tx`select id from auth.users where lower(email) = ${i.email}`;
  if (u) {
    if (o.signedInEmail !== i.email) throw new Error('SIGN_IN');
    userId = u.id as string;
  } else {
    userId = await createLogin(tx, i.email, o.password ?? '', i.full_name ?? '');
  }
  await tx`insert into core.profiles (id, email) values (${userId}, ${i.email}) on conflict (id) do nothing`;
  for (const b of i.brand_ids as string[]) {
    await tx`insert into lens.members (brand_id, user_id, level, see_money, created_by) select ${b}, ${userId}, ${i.level}, ${i.see_money}, ${i.created_by} where exists (select 1 from core.brands where id = ${b}) on conflict (brand_id, user_id) do update set level = excluded.level, see_money = excluded.see_money`;
    await audit(tx, { brandId: b, actorUserId: userId, action: 'lens.invite.accepted', entityType: 'lens', details: { level: i.level } });
  }
  await tx`update lens.invites set accepted_at = now(), accepted_by = ${userId} where id = ${i.id}`;
  return { email: i.email as string, brandId: (i.brand_ids as string[])[0]! };
}

export async function setMember(tx: Tx, c: Ctx, userId: string, l: string, seeMoney: boolean, agency = true) {
  const [was] = await tx`select level from lens.members where brand_id = ${c.brandId} and user_id = ${userId}`;
  noOwner(agency, l, was?.level ?? '');
  const r = await tx`update lens.members set level = ${level.parse(l)}, see_money = ${seeMoney} where brand_id = ${c.brandId} and user_id = ${userId} returning user_id`;
  if (!r.length) throw new Error('Person not found.');
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.member.changed', entityType: 'lens', details: { userId, level: l, money: seeMoney } });
}
export async function removeMember(tx: Tx, c: Ctx, userId: string, agency = true) {
  const [was] = await tx`select level from lens.members where brand_id = ${c.brandId} and user_id = ${userId}`;
  noOwner(agency, was?.level ?? '');
  await tx`delete from lens.members where brand_id = ${c.brandId} and user_id = ${userId}`;
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.member.removed', entityType: 'lens', details: { userId } });
}

const CURRENCIES = ['PKR', 'USD', 'GBP', 'AED', 'SAR', 'EUR', 'CAD', 'AUD', 'INR'] as const;
export const ProjectSchema = z.object({ name: z.string().trim().min(2, 'Type the project name.').max(120), currency: z.enum(CURRENCIES), timezone: z.string().min(3).max(60) });
export { CURRENCIES };
/** A project is a brand of the same organization, with empty Track defaults and its own ad targets. */
export async function createProject(tx: Tx, c: Ctx, input: z.input<typeof ProjectSchema>) {
  const d = ProjectSchema.parse(input);
  try { new Intl.DateTimeFormat('en', { timeZone: d.timezone }); } catch { throw new Error('Unknown time zone.'); }
  const base = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'project';
  const [taken] = await tx`select 1 from core.brands where slug = ${base}`, slug = taken ? `${base}-${randomUUID().slice(0, 5)}` : base;
  const [b] = await tx`insert into core.brands (organization_id, name, slug, currency, timezone) select organization_id, ${d.name}, ${slug}, ${d.currency}, ${d.timezone} from core.brands where id = ${c.brandId} returning id`;
  const id = b!.id as string;
  await tx`insert into track.notification_settings (brand_id) values (${id})`;
  await tx`insert into track.brand_themes (brand_id) values (${id})`;
  await tx`insert into track.courier_connections (brand_id, provider_code, label, status, verified_at) values (${id}, 'manual', 'Manual tracking', 'verified', now())`;
  await ensureDefaultRules(tx, id);
  await initializeGrowth(tx, id, { currency: d.currency });
  await audit(tx, { brandId: id, actorUserId: c.userId, action: 'brand.created', details: { name: d.name, from: 'analytics' } });
  return id;
}

// --- Agency view: companies with their own login -------------------------------------------------------------------------
const website = z.string().trim().max(200).transform((v) => (v && !/^https?:\/\//i.test(v) ? `https://${v}` : v)).refine((v) => !v || (/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(v) && URL.canParse(v)), 'The website should look like brand.com');
const count = (m: string) => z.string().trim().regex(/^\d{0,6}$/, m).transform((v) => (v === '' ? null : Number(v)));
export const ClientSchema = ProjectSchema.extend({ website, email, person: z.string().trim().max(120), password, monthlyCredits: count('Credits must be a whole number.') });
/**
 * Adds a company and its owner in one go. An address that already has an account keeps its own password and only gets access;
 * the caller tells the agency so.
 */
export async function createClient(tx: Tx, c: Ctx, input: z.input<typeof ClientSchema>) {
  const d = ClientSchema.parse(input), id = await createProject(tx, c, d);
  await tx`update core.brands set storefront_url = ${d.website || null} where id = ${id}`;
  await tx`insert into lens.settings (brand_id, monthly_credits) values (${id}, ${d.monthlyCredits}) on conflict (brand_id) do update set monthly_credits = excluded.monthly_credits`;
  return { id, existing: (await addLogin(tx, { ...c, brandId: id }, { email: d.email, name: d.person, password: d.password, level: 'owner', seeMoney: true })).existing };
}
export async function addLogin(tx: Tx, c: Ctx, i: { email: string; name: string; password: string; level: string; seeMoney: boolean }) {
  const mail = email.parse(i.email), l = level.parse(i.level), [u] = await tx`select id from auth.users where lower(email) = ${mail}`;
  if (!u) password.parse(i.password);
  const userId = (u?.id as string) ?? await createLogin(tx, mail, i.password, i.name.trim().slice(0, 120));
  await tx`insert into core.profiles (id, email) values (${userId}, ${mail}) on conflict (id) do nothing`;
  const r = await tx`insert into lens.members (brand_id, user_id, level, see_money, created_by) values (${c.brandId}, ${userId}, ${l}, ${i.seeMoney}, ${c.userId}) on conflict do nothing returning user_id`;
  if (!r.length) throw new Error('This person already has access to this company.');
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.login.created', entityType: 'lens', details: { userId, level: l, existing: !!u } });
  return { existing: !!u };
}
/** The agency may set a new password only for somebody whose account serves nothing but companies this agency manages. */
export async function resetPassword(tx: Tx, c: Ctx, userId: string, pass: string, managed: string[]) {
  const pw = password.parse(pass);
  const [ok] = await tx`select 1 from lens.members m where m.brand_id = ${c.brandId} and m.user_id = ${userId}
    and not exists (select 1 from lens.members x where x.user_id = m.user_id and not (x.brand_id = any(${managed}::uuid[])))
    and not exists (select 1 from core.organization_members x where x.user_id = m.user_id) and not exists (select 1 from core.brand_members x where x.user_id = m.user_id)
    and not exists (select 1 from core.profiles p where p.id = m.user_id and p.is_platform_admin)`;
  if (!ok) throw new Error('This account is also used elsewhere, so only that person can change its password.');
  await tx`update auth.users set encrypted_password = extensions.crypt(${pw}, extensions.gen_salt('bf', 10)), updated_at = now() where id = ${userId}`;
  await tx`delete from auth.sessions where user_id = ${userId}`;
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.password.reset', entityType: 'lens', details: { userId } });
}
export const CompanySchema = z.object({ name: ProjectSchema.shape.name, website });
export async function saveCompany(tx: Tx, c: Ctx, input: z.input<typeof CompanySchema>, industry?: string) {
  const d = CompanySchema.parse(input);
  await tx`update core.brands set name = ${d.name}, storefront_url = ${d.website || null} where id = ${c.brandId}`;
  if (industry !== undefined) await tx`insert into lens.settings (brand_id, industry) values (${c.brandId}, ${industry.trim().slice(0, 80) || null}) on conflict (brand_id) do update set industry = excluded.industry, updated_at = now()`;
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.company.saved', entityType: 'lens', details: { name: d.name } });
}
export async function saveCredits(tx: Tx, c: Ctx, i: { monthly: string; perBrand: string }) {
  const m = count('Credits must be a whole number.').parse(i.monthly), b = z.coerce.number().int().min(1, 'At least 1 credit for each competitor.').max(40, 'At most 40 credits for each competitor.').parse(i.perBrand);
  await tx`insert into lens.settings (brand_id, monthly_credits, credits_per_brand) values (${c.brandId}, ${m}, ${b}) on conflict (brand_id) do update set monthly_credits = excluded.monthly_credits, credits_per_brand = excluded.credits_per_brand, updated_at = now()`;
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.credits.limit', entityType: 'lens', details: { monthly: m, perBrand: b } });
}
export const finishSetup = (tx: Tx, c: Ctx) => tx`insert into lens.settings (brand_id, setup_done_at) values (${c.brandId}, now()) on conflict (brand_id) do update set setup_done_at = coalesce(lens.settings.setup_done_at, now())`;

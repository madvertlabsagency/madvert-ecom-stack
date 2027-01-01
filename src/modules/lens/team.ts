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

export const LEVELS = { client: ['Client', 'Sees reports, boards and briefs. Changes nothing.'], creator: ['Team member', 'Also writes briefs, moves work, saves boards and contacts creators.'], manager: ['Manager', 'Also approves briefs, connects ad accounts and sets targets.'] } as const;
export type Level = keyof typeof LEVELS;
const level = z.enum(['client', 'creator', 'manager']);

export const InviteSchema = z.object({ email: z.string().trim().toLowerCase().email('Type a valid email.').max(200), name: z.string().trim().max(120).default(''), level, seeMoney: z.boolean(), brandIds: z.array(z.string().uuid()).min(1, 'Choose at least one project.').max(50) });
/** `allowed` holds the projects the inviter administers; the caller works that out with lens.can(…, 'admin'). */
export async function createInvite(tx: Tx, c: Ctx, allowed: string[], input: z.input<typeof InviteSchema>) {
  const d = InviteSchema.parse(input);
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
    const pw = z.string().min(10, 'Use at least 10 characters for the password.').max(72, 'Use at most 72 characters.').parse(o.password ?? '');
    userId = randomUUID();
    await tx`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, confirmation_token, recovery_token, email_change_token_new, email_change, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      values ('00000000-0000-0000-0000-000000000000', ${userId}, 'authenticated', 'authenticated', ${i.email}, extensions.crypt(${pw}, extensions.gen_salt('bf', 10)), now(), '', '', '', '', ${tx.json({ provider: 'email', providers: ['email'] })}, ${tx.json({ name: i.full_name ?? '' })}, now(), now())`;
    await tx`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values (${userId}, ${userId}, ${tx.json({ sub: userId, email: i.email, email_verified: true })}, 'email', now(), now(), now())`;
  }
  await tx`insert into core.profiles (id, email) values (${userId}, ${i.email}) on conflict (id) do nothing`;
  for (const b of i.brand_ids as string[]) {
    await tx`insert into lens.members (brand_id, user_id, level, see_money, created_by) select ${b}, ${userId}, ${i.level}, ${i.see_money}, ${i.created_by} where exists (select 1 from core.brands where id = ${b}) on conflict (brand_id, user_id) do update set level = excluded.level, see_money = excluded.see_money`;
    await audit(tx, { brandId: b, actorUserId: userId, action: 'lens.invite.accepted', entityType: 'lens', details: { level: i.level } });
  }
  await tx`update lens.invites set accepted_at = now(), accepted_by = ${userId} where id = ${i.id}`;
  return { email: i.email as string, brandId: (i.brand_ids as string[])[0]! };
}

export async function setMember(tx: Tx, c: Ctx, userId: string, l: string, seeMoney: boolean) {
  const r = await tx`update lens.members set level = ${level.parse(l)}, see_money = ${seeMoney} where brand_id = ${c.brandId} and user_id = ${userId} returning user_id`;
  if (!r.length) throw new Error('Person not found.');
  await audit(tx, { brandId: c.brandId, actorUserId: c.userId, action: 'lens.member.changed', entityType: 'lens', details: { userId, level: l, money: seeMoney } });
}
export async function removeMember(tx: Tx, c: Ctx, userId: string) {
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

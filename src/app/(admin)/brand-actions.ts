'use server';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { requireBrand, requireStaff } from '@/core/auth';
import { asSystem, asUser, staffAction } from '@/core/db';
import { audit } from '@/core/audit';
import { ensureDefaultRules } from '@/modules/track/automations/engine';
import { ThemeSettings } from '@/modules/track/theme';

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, 'lowercase letters, digits and dashes');
const optUrl = z.string().trim().url().refine((u) => u.startsWith('https://'), 'must start with https://').or(z.literal('')).optional().default('');

/** Organizations are created by platform admins (MT_BOOTSTRAP_ADMIN_EMAILS). The creator becomes owner. */
export async function createOrganization(form: FormData) {
  const staff = await requireStaff();
  if (!staff.isPlatformAdmin) throw new Error('Only platform administrators can create organizations.');
  const name = z.string().trim().min(2).max(120).parse(form.get('name'));
  const s = slug.parse(form.get('slug'));
  await asSystem(async (tx) => {
    const [o] = await tx`insert into core.organizations (name, slug) values (${name}, ${s}) returning id`;
    await tx`insert into core.organization_members (organization_id, user_id, role) values (${o!.id}, ${staff.userId}, 'owner')`;
    await audit(tx, { organizationId: o!.id, actorUserId: staff.userId, actorKind: 'user', action: 'organization.created', details: { name } });
  });
  redirect('/setup');
}

const BrandIn = z.object({
  organization_id: z.string().uuid(), name: z.string().trim().min(2).max(120), slug,
  currency: z.string().regex(/^[A-Z]{3}$/).default('PKR'), timezone: z.string().min(3).max(60).default('Asia/Karachi'),
});
export async function createBrand(form: FormData) {
  const staff = await requireStaff();
  const d = BrandIn.parse(Object.fromEntries(form));
  try { new Intl.DateTimeFormat('en', { timeZone: d.timezone }); } catch { throw new Error('Unknown time zone'); }
  // The id is generated here: `insert ... returning` would be checked against the SELECT policy, which can't
  // see the new brand until the statement ends, so Postgres would reject it.
  const brandId = randomUUID();
  const id = await asUser(staff.userId, async (tx) => {
    await tx`insert into core.brands (id, organization_id, name, slug, currency, timezone) values (${brandId}, ${d.organization_id}, ${d.name}, ${d.slug}, ${d.currency}, ${d.timezone})`;
    const b = { id: brandId };
    await tx`insert into track.notification_settings (brand_id) values (${b.id})`;
    await tx`insert into track.brand_themes (brand_id) values (${b.id})`;
    await tx`insert into track.courier_connections (brand_id, provider_code, label, status, verified_at) values (${b.id}, 'manual', 'Manual tracking', 'verified', now())`;
    await ensureDefaultRules(tx, b.id);
    await audit(tx, { brandId: b.id, action: 'brand.created', details: { name: d.name } });
    return b.id;
  });
  (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect('/setup');
}

const BrandEdit = z.object({
  name: z.string().trim().min(2).max(120), currency: z.string().regex(/^[A-Z]{3}$/), timezone: z.string().min(3).max(60),
  storefront_url: optUrl, tracking_page_url: optUrl, support_url: optUrl, return_policy_url: optUrl, shipping_policy_url: optUrl,
  support_email: z.string().trim().email().or(z.literal('')).optional().default(''),
  support_phone: z.string().trim().max(30).optional().default(''), support_whatsapp: z.string().trim().max(30).optional().default(''),
});
export async function updateBrand(form: FormData) {
  const staff = await requireBrand();
  const d = BrandEdit.parse(Object.fromEntries(form));
  await asUser(staff.userId, async (tx) => {
    await tx`update core.brands set name = ${d.name}, currency = ${d.currency}, timezone = ${d.timezone}, storefront_url = ${d.storefront_url || null},
               tracking_page_url = ${d.tracking_page_url || null}, support_url = ${d.support_url || null}, return_policy_url = ${d.return_policy_url || null},
               shipping_policy_url = ${d.shipping_policy_url || null}, support_email = ${d.support_email || null}, support_phone = ${d.support_phone || null},
               support_whatsapp = ${d.support_whatsapp || null}, show_powered_by = ${form.get('show_powered_by') === 'on'}
             where id = ${staff.brand.id}`;
    await audit(tx, { brandId: staff.brand.id, action: 'brand.updated' });
  });
  revalidatePath('/brands');
}

export async function addDomain(form: FormData) {
  const staff = await requireBrand();
  const host = z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/).parse(form.get('hostname'));
  const purpose = z.enum(['storefront', 'tracking']).parse(form.get('purpose'));
  await asUser(staff.userId, async (tx) => {
    await tx`insert into core.brand_domains (brand_id, hostname, purpose) values (${staff.brand.id}, ${host}, ${purpose})`;
    await audit(tx, { brandId: staff.brand.id, action: 'domain.added', details: { host } });
  });
  revalidatePath('/brands');
}

/** Domain verification: DNS TXT record `_madvert-track.<host>` must contain the verification token. */
export async function verifyDomain(form: FormData) {
  const staff = await requireBrand();
  const id = z.string().uuid().parse(form.get('id'));
  const { resolveTxt } = await import('node:dns/promises');
  let msg = '';
  await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
    const [d] = await tx`select hostname, verification_token from core.brand_domains where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!d) throw new Error('Not found');
    let ok = false;
    try { ok = (await resolveTxt(`_madvert-track.${d.hostname}`)).flat().includes(d.verification_token); } catch { ok = false; }
    if (ok) await tx`update core.brand_domains set verified_at = now() where id = ${id}`;
    msg = ok ? 'ok=Domain verified' : `err=${encodeURIComponent(`TXT record _madvert-track.${d.hostname} not found or does not match yet`)}`;
    await audit(tx, { brandId: staff.brand.id, action: ok ? 'domain.verified' : 'domain.verify_failed', details: { host: d.hostname } });
  });
  redirect(`/brands?${msg}`);
}

export async function saveTheme(form: FormData) {
  const staff = await requireBrand();
  const raw = Object.fromEntries(form);
  const bools = ['show_support', 'show_return_policy', 'show_recommendations', 'show_powered_by'];
  const parsed = ThemeSettings.parse({ ...raw, ...Object.fromEntries(bools.map((b) => [b, raw[b] === 'on'])) });
  const publish = form.get('publish') === '1';
  await asUser(staff.userId, async (tx) => {
    await tx`insert into track.brand_themes (brand_id, draft) values (${staff.brand.id}, ${tx.json(parsed as never)})
             on conflict (brand_id) do update set draft = excluded.draft, updated_at = now()`;
    if (publish) await tx`update track.brand_themes set published = draft, published_at = now(), published_by = ${staff.userId} where brand_id = ${staff.brand.id}`;
    await audit(tx, { brandId: staff.brand.id, action: publish ? 'theme.published' : 'theme.draft_saved' });
  });
  revalidatePath('/designer');
}

const ROLES = ['owner', 'admin', 'operations', 'finance', 'support', 'viewer'] as const;
/** Adds an existing Supabase Auth user (invited from Supabase) to the organization with a role. */
export async function addMember(form: FormData) {
  const staff = await requireBrand();
  const email = z.string().trim().toLowerCase().email().parse(form.get('email'));
  const role = z.enum(ROLES).parse(form.get('role'));
  let msg = 'ok=Member added';
  await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
    const [p] = await tx`select id from core.profiles where lower(email) = ${email}`;
    if (!p) { msg = `err=${encodeURIComponent('No account with that email yet. Invite them in Supabase Auth first; they appear here after their first sign-in.')}`; return; }
    if (role === 'owner') {
      const [me] = await tx`select role from core.organization_members where organization_id = ${staff.brand.organization_id} and user_id = ${staff.userId}`;
      if (me?.role !== 'owner') throw new Error('Only owners can add owners.');
    }
    await tx`insert into core.organization_members (organization_id, user_id, role) values (${staff.brand.organization_id}, ${p.id}, ${role})
             on conflict (organization_id, user_id) do update set role = excluded.role`;
    await audit(tx, { brandId: staff.brand.id, action: 'member.added', details: { email, role } });
  });
  redirect(`/team?${msg}`);
}

export async function removeMember(form: FormData) {
  const staff = await requireBrand();
  const userId = z.string().uuid().parse(form.get('user_id'));
  if (userId === staff.userId) throw new Error('You cannot remove yourself.');
  await asUser(staff.userId, async (tx) => {
    const r = await tx`delete from core.organization_members where organization_id = ${staff.brand.organization_id} and user_id = ${userId} and role <> 'owner' returning user_id`;
    if (r.length) await audit(tx, { brandId: staff.brand.id, action: 'member.removed', details: { userId } });
  });
  revalidatePath('/team');
}

export async function updateSettings(form: FormData) {
  const staff = await requireBrand();
  const time = z.string().regex(/^\d{2}:\d{2}$/).or(z.literal(''));
  const qs = time.parse(form.get('quiet_hours_start') ?? ''), qe = time.parse(form.get('quiet_hours_end') ?? '');
  const from = z.string().trim().max(200).parse(form.get('email_from') ?? '');
  const reply = z.string().trim().email().or(z.literal('')).parse(form.get('email_reply_to') ?? '');
  const messaging = form.get('messaging_enabled') === 'on';
  await asUser(staff.userId, async (tx) => {
    await tx`insert into track.notification_settings (brand_id) values (${staff.brand.id}) on conflict do nothing`;
    await tx`update track.notification_settings set quiet_hours_start = ${qs || null}, quiet_hours_end = ${qe || null}, email_from = ${from || null},
               email_reply_to = ${reply || null}, skip_when_shopify_notifies = ${form.get('skip_when_shopify_notifies') === 'on'}, updated_at = now()
             where brand_id = ${staff.brand.id}`;
    await tx`update core.brands set messaging_enabled = ${messaging} where id = ${staff.brand.id}`;
    await audit(tx, { brandId: staff.brand.id, action: 'settings.updated', details: { messaging } });
  });
  revalidatePath('/settings');
}

export async function retryJob(form: FormData) {
  const staff = await requireBrand();
  const id = z.coerce.number().int().parse(form.get('id'));
  await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
    await tx`update core.background_jobs set status = 'queued', attempts = 0, run_at = now(), last_error = null where id = ${id} and brand_id = ${staff.brand.id} and status in ('dead', 'failed')`;
    await audit(tx, { brandId: staff.brand.id, action: 'job.retried', details: { id } });
  });
  revalidatePath('/health');
}

export async function loadDemoData() {
  const staff = await requireBrand();
  await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
    const { seedDemo } = await import('@/modules/track/demo');
    await seedDemo(tx, staff.brand.id);
    await audit(tx, { brandId: staff.brand.id, action: 'demo.loaded' });
  });
  redirect('/track?demo=1');
}

export async function clearDemoData() {
  const staff = await requireBrand();
  await staffAction(staff.userId, staff.brand.id, 'manage', async (tx) => {
    await tx`delete from track.shipments where brand_id = ${staff.brand.id} and is_demo`;
    await tx`delete from track.orders where brand_id = ${staff.brand.id} and is_demo`;
    await audit(tx, { brandId: staff.brand.id, action: 'demo.cleared' });
  });
  redirect('/track');
}

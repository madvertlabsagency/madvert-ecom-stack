/**
 * Engage write operations. Callers run them inside engageAction with the right capability; every change is audited.
 * Nothing here sends a message, issues a refund or creates a financial commitment.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { emailHash, phoneHash } from '@/core/crypto';
import type { Ctx } from './access';
import { attachKeys, keysFor, maskedFor, nextCustomerCode } from './sync';
import { RulesSchema, resolveRules } from './rules';
import { GroupSchema } from './segments';
import { ensureSystemSegments } from './queries';
import { refreshStats } from './stats';
import { CATEGORIES, dueAt, triage, type Category, type Priority } from './support';

/** Does the acting person hold 'approve'? Checked with their own claims, then the system role is restored. */
export async function canApprove(tx: Tx, c: Ctx): Promise<boolean> {
  if (!c.userId) return false;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: c.userId, role: 'authenticated' })}, true)`;
  const [r] = await tx`select engage.can(${c.brandId}, 'approve') as ok`;
  return Boolean(r?.ok);
}

const log = (tx: Tx, c: Ctx, action: string, entityType: string, entityId: string, details: Record<string, unknown> = {}) =>
  audit(tx, { brandId: c.brandId, actorUserId: c.userId, actorKind: c.userId ? 'user' : 'system', action: `engage.${action}`, entityType, entityId, details });

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
export async function initializeEngage(tx: Tx, brandId: string, opts: { isDemo?: boolean; currency?: string } = {}) {
  await tx`insert into engage.settings (brand_id, is_demo, currency) values (${brandId}, ${opts.isDemo ?? false}, ${opts.currency ?? 'PKR'}) on conflict do nothing`;
  await ensureSystemSegments(tx, brandId, resolveRules({}));
}

export async function updateRules(tx: Tx, c: Ctx, input: unknown) {
  const rules = RulesSchema.parse(input);
  if (rules.winbackMaxDays <= rules.winbackMinDays) throw new Error('Win-back maximum must be greater than the minimum');
  await tx`update engage.settings set rules = ${tx.json(rules as never)} where brand_id = ${c.brandId}`;
  await ensureSystemSegments(tx, c.brandId, rules);
  await refreshStats(tx, c.brandId, c.today);
  await log(tx, c, 'rules.updated', 'settings', c.brandId);
}

export async function setSafety(tx: Tx, c: Ctx, input: { emergencyStop: boolean; aiEnabled: boolean }) {
  // messaging_enabled is deliberately not settable here: it needs verified credentials, templates and a live test (CONSENT_AND_MESSAGING.md).
  await tx`update engage.settings set automation_emergency_stop = ${input.emergencyStop}, ai_enabled = ${input.aiEnabled} where brand_id = ${c.brandId}`;
  await log(tx, c, 'safety.updated', 'settings', c.brandId, input);
}

export async function grantRole(tx: Tx, c: Ctx, email: string, role: string) {
  const R = z.enum(['crm_manager', 'support_lead', 'support_agent', 'retention_marketer', 'influencer_manager', 'analyst']).parse(role);
  const [p] = await tx`select p.id from core.profiles p where lower(p.email) = ${email.trim().toLowerCase()} and (
      exists (select 1 from core.organization_members m join core.brands b on b.organization_id = m.organization_id where b.id = ${c.brandId} and m.user_id = p.id)
      or exists (select 1 from core.brand_members bm where bm.brand_id = ${c.brandId} and bm.user_id = p.id))`;
  if (!p) throw new Error('No team member with that email. Invite them to the brand first (Team).');
  await tx`insert into engage.role_grants (brand_id, user_id, role, granted_by) values (${c.brandId}, ${p.id}, ${R}, ${c.userId}) on conflict do nothing`;
  await log(tx, c, 'role.granted', 'profile', p.id, { role: R });
}
export async function revokeRole(tx: Tx, c: Ctx, userId: string, role: string) {
  await tx`delete from engage.role_grants where brand_id = ${c.brandId} and user_id = ${userId} and role = ${role}`;
  await log(tx, c, 'role.revoked', 'profile', userId, { role });
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------
const CustomerIn = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'phone number').nullable().optional(),
  source: z.enum(['offline', 'whatsapp', 'instagram', 'wholesale', 'marketplace', 'manual']),
  language: z.enum(['en', 'ur', 'roman_ur', 'ar', 'other']).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  country: z.string().trim().length(2).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  isWholesale: z.boolean().default(false),
});

/** Adds a customer acquired outside Shopify. Refuses an email/phone that already belongs to another customer. */
export async function createCustomer(tx: Tx, c: Ctx, input: z.input<typeof CustomerIn>): Promise<string> {
  const d = CustomerIn.parse(input);
  const keys = keysFor(d.email ?? null, d.phone ?? null);
  const [dupe] = await tx`select c.code from engage.identities i join engage.customers c on c.id = i.customer_id
                          where i.brand_id = ${c.brandId} and ((i.kind = 'email_hash' and i.value = ${keys.email_hash ?? ''}) or (i.kind = 'phone_hash' and i.value = ${keys.phone_hash ?? ''})) limit 1`;
  if (dupe) throw new Error(`That email or phone already belongs to ${dupe.code}. Open that customer instead.`);
  const code = await nextCustomerCode(tx, c.brandId);
  const m = maskedFor(d.email ?? null, d.phone ?? null);
  const [row] = await tx`insert into engage.customers (brand_id, code, display_name, first_name, acquisition_source, is_wholesale, preferred_language, city, country, tags, email_masked, phone_last4)
    values (${c.brandId}, ${code}, ${d.name}, ${d.name.split(/\s+/)[0]!}, ${d.source}, ${d.isWholesale || d.source === 'wholesale'}, ${d.language ?? null}, ${d.city ?? null}, ${d.country?.toUpperCase() ?? null},
            ${d.tags.map((t) => t.toLowerCase())}, ${m.email_masked}, ${m.phone_last4}) returning id`;
  if (d.email || d.phone) await tx`insert into engage.customer_contacts (customer_id, brand_id, email, phone) values (${row!.id}, ${c.brandId}, ${d.email ?? null}, ${d.phone ?? null})`;
  await attachKeys(tx, c.brandId, row!.id, keys, d.source, 'added by staff');
  await refreshStats(tx, c.brandId, c.today);
  await log(tx, c, 'customer.created', 'customer', row!.id, { source: d.source });
  return row!.id as string;
}

const UpdateIn = z.object({
  id: z.string().uuid(), name: z.string().trim().min(1).max(160), language: z.enum(['en', 'ur', 'roman_ur', 'ar', 'other']).nullable(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20), isWholesale: z.boolean(), city: z.string().trim().max(80).nullable(),
});
export async function updateCustomer(tx: Tx, c: Ctx, input: z.input<typeof UpdateIn>) {
  const d = UpdateIn.parse(input);
  const r = await tx`update engage.customers set display_name = ${d.name}, preferred_language = ${d.language}, tags = ${d.tags.map((t) => t.toLowerCase())}, is_wholesale = ${d.isWholesale}, city = ${d.city}
                     where id = ${d.id} and brand_id = ${c.brandId} and status = 'active'`;
  if (!r.count) throw new Error('Customer not found');
  await log(tx, c, 'customer.updated', 'customer', d.id);
}

export async function addNote(tx: Tx, c: Ctx, customerId: string, body: string) {
  const b = z.string().trim().min(1).max(2000).parse(body);
  const [cu] = await tx`select id from engage.customers where id = ${customerId} and brand_id = ${c.brandId}`;
  if (!cu) throw new Error('Customer not found');
  await tx`insert into engage.customer_notes (brand_id, customer_id, body, author_id) values (${c.brandId}, ${customerId}, ${b}, ${c.userId})`;
  await log(tx, c, 'note.added', 'customer', customerId);
}

// ---------------------------------------------------------------------------
// Consent and suppression
// ---------------------------------------------------------------------------
const ConsentIn = z.object({
  customerId: z.string().uuid(), channel: z.enum(['email', 'whatsapp', 'sms']), status: z.enum(['granted', 'denied', 'withdrawn']),
  source: z.enum(['staff', 'customer_request', 'import']), evidence: z.string().trim().min(3, 'Evidence is required (where and how the customer said this)').max(300),
});
/** Records what the customer told us. Granting needs evidence; a withdrawal also adds a suppression so it can never be missed. */
export async function recordConsent(tx: Tx, c: Ctx, input: z.input<typeof ConsentIn>) {
  const d = ConsentIn.parse(input);
  const [cu] = await tx`select id from engage.customers where id = ${d.customerId} and brand_id = ${c.brandId} and status = 'active'`;
  if (!cu) throw new Error('Customer not found');
  await tx`insert into engage.consent_events (brand_id, customer_id, channel, status, source, evidence, recorded_by) values (${c.brandId}, ${d.customerId}, ${d.channel}, ${d.status}, ${d.source}, ${d.evidence}, ${c.userId})`;
  if (d.status === 'withdrawn') await suppressCustomer(tx, c, d.customerId, d.channel, 'opt_out', d.evidence);
  if (d.status === 'granted') {
    const sup = await tx`select 1 from engage.suppressions s join engage.identities i on i.value = s.value_hash and i.brand_id = s.brand_id
                         where s.brand_id = ${c.brandId} and i.customer_id = ${d.customerId} and s.channel in (${d.channel}, 'all')`;
    if (sup.length) throw new Error('This customer is on the suppression list for this channel. Remove the suppression first if the customer has clearly opted back in.');
  }
  await log(tx, c, 'consent.recorded', 'customer', d.customerId, { channel: d.channel, status: d.status, source: d.source });
}

/** Suppresses every known address/number of a customer for a channel. */
export async function suppressCustomer(tx: Tx, c: Ctx, customerId: string, channel: 'email' | 'whatsapp' | 'sms' | 'all', reason: 'opt_out' | 'bounce' | 'complaint' | 'legal' | 'staff' | 'redacted', note?: string) {
  const kinds = channel === 'email' ? ['email_hash'] : channel === 'all' ? ['email_hash', 'phone_hash'] : ['phone_hash'];
  const ids = await tx`select kind, value from engage.identities where customer_id = ${customerId} and brand_id = ${c.brandId} and kind = any(${kinds})`;
  for (const i of ids) {
    const ch = channel === 'all' ? 'all' : channel;
    await tx`insert into engage.suppressions (brand_id, channel, value_hash, customer_id, reason, note, created_by) values (${c.brandId}, ${ch}, ${i.value}, ${customerId}, ${reason}, ${note ?? null}, ${c.userId})
             on conflict (brand_id, channel, value_hash) do nothing`;
  }
  if (!ids.length) await tx`insert into engage.suppressions (brand_id, channel, value_hash, customer_id, reason, note, created_by) values (${c.brandId}, ${channel}, ${'customer:' + customerId}, ${customerId}, ${reason}, ${note ?? null}, ${c.userId})
             on conflict (brand_id, channel, value_hash) do nothing`;
}

/** Suppresses a raw email/phone typed by staff (hashed; the raw value is not stored). */
export async function addSuppression(tx: Tx, c: Ctx, input: { channel: string; value: string; reason: string; note?: string }) {
  const ch = z.enum(['email', 'whatsapp', 'sms', 'all']).parse(input.channel);
  const reason = z.enum(['opt_out', 'bounce', 'complaint', 'legal', 'staff']).parse(input.reason);
  const v = input.value.trim();
  const hash = v.includes("@") ? emailHash(z.string().email().parse(v)) : phoneHash(z.string().regex(/^\+?[0-9 ()-]{7,20}$/, 'phone number').parse(v));
  if (ch === 'email' && !v.includes('@')) throw new Error('Enter an email address for the email channel');
  if (!hash) throw new Error('Enter a full phone number (at least 10 digits)');
  await tx`insert into engage.suppressions (brand_id, channel, value_hash, reason, note, created_by) values (${c.brandId}, ${ch}, ${hash}, ${reason}, ${input.note ?? null}, ${c.userId})
           on conflict (brand_id, channel, value_hash) do update set reason = excluded.reason, note = excluded.note`;
  await log(tx, c, 'suppression.added', 'suppression', hash.slice(0, 12), { channel: ch, reason });
}
export async function removeSuppression(tx: Tx, c: Ctx, id: string) {
  const r = await tx`delete from engage.suppressions where id = ${id} and brand_id = ${c.brandId} and reason <> 'redacted' returning channel`;
  if (!r.length) throw new Error('Suppression not found (erasure suppressions cannot be removed)');
  await log(tx, c, 'suppression.removed', 'suppression', id);
}

// ---------------------------------------------------------------------------
// Duplicate review and merge
// ---------------------------------------------------------------------------
/** A person merges `loserId` into `survivorId`: orders, identities, notes, tickets, consent and contacts move; the loser is kept as 'merged'. */
export async function mergeCustomers(tx: Tx, c: Ctx, survivorId: string, loserId: string) {
  if (!c.userId) throw new Error('Only a person can merge customers');
  if (survivorId === loserId) throw new Error('Choose two different customers');
  const both = await tx`select id, code from engage.customers where brand_id = ${c.brandId} and id in (${survivorId}, ${loserId}) and status = 'active' for update`;
  if (both.length !== 2) throw new Error('Both customers must exist and be active');
  await tx`update engage.order_links set customer_id = ${survivorId}, matched_by = 'manual' where customer_id = ${loserId}`;
  await tx`update engage.identities set customer_id = ${survivorId} where customer_id = ${loserId}`;
  await tx`update engage.customer_notes set customer_id = ${survivorId} where customer_id = ${loserId}`;
  await tx`update engage.tickets set customer_id = ${survivorId} where customer_id = ${loserId}`;
  await tx`update engage.suppressions set customer_id = ${survivorId} where customer_id = ${loserId}`;
  if (await tx`select 1 from core.brands where id = ${c.brandId} and is_demo`.then((r) => r.length)) await tx`update engage.demo_orders set customer_id = ${survivorId} where customer_id = ${loserId}`;
  // Consent history is copied (the ledger is append-only), keeping the original times so the latest state wins correctly.
  await tx`insert into engage.consent_events (brand_id, customer_id, channel, purpose, status, source, evidence, recorded_by, recorded_at)
           select brand_id, ${survivorId}, channel, purpose, status, source, coalesce(evidence, '') || ' (merged)', recorded_by, recorded_at from engage.consent_events where customer_id = ${loserId}`;
  await tx`insert into engage.customer_contacts (customer_id, brand_id, email, phone) select ${survivorId}, brand_id, email, phone from engage.customer_contacts where customer_id = ${loserId}
           on conflict (customer_id) do update set email = coalesce(engage.customer_contacts.email, excluded.email), phone = coalesce(engage.customer_contacts.phone, excluded.phone)`;
  await tx`update engage.customers s set tags = (select array(select distinct unnest(s.tags || l.tags))), is_wholesale = s.is_wholesale or l.is_wholesale
             from engage.customers l where s.id = ${survivorId} and l.id = ${loserId}`;
  await tx`update engage.customers set status = 'merged', merged_into = ${survivorId} where id = ${loserId}`;
  await tx`update engage.merge_candidates set status = 'merged', reviewed_by = ${c.userId}, reviewed_at = now()
           where brand_id = ${c.brandId} and ((a_id = ${survivorId} and b_id = ${loserId}) or (a_id = ${loserId} and b_id = ${survivorId}))`;
  await tx`update engage.merge_candidates set status = 'dismissed', reviewed_by = ${c.userId}, reviewed_at = now() where status = 'pending' and (a_id = ${loserId} or b_id = ${loserId})`;
  await refreshStats(tx, c.brandId, c.today);
  await log(tx, c, 'customer.merged', 'customer', survivorId, { merged: loserId });
}

export async function dismissCandidate(tx: Tx, c: Ctx, id: string) {
  const r = await tx`update engage.merge_candidates set status = 'dismissed', reviewed_by = ${c.userId}, reviewed_at = now() where id = ${id} and brand_id = ${c.brandId} and status = 'pending'`;
  if (!r.count) throw new Error('Candidate not found');
  await log(tx, c, 'duplicate.dismissed', 'merge_candidate', id);
}

/** Staff flag two customers as possible duplicates (still needs a review to merge). */
export async function flagDuplicate(tx: Tx, c: Ctx, aCode: string, bCode: string, reason: string) {
  const rows = await tx`select id, code from engage.customers where brand_id = ${c.brandId} and status = 'active' and code in (${aCode.trim().toUpperCase()}, ${bCode.trim().toUpperCase()})`;
  if (rows.length !== 2) throw new Error('Enter two different active customer codes (CU-00001)');
  const [x, y] = [rows[0]!.id, rows[1]!.id].sort();
  await tx`insert into engage.merge_candidates (brand_id, a_id, b_id, reason) values (${c.brandId}, ${x}, ${y}, ${`Flagged by staff: ${reason.slice(0, 200)}`}) on conflict (brand_id, a_id, b_id) do update set status = 'pending'`;
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------
export async function saveSegment(tx: Tx, c: Ctx, input: { id?: string; name: string; description?: string; definition: unknown; marketingChannel?: string | null }) {
  const def = GroupSchema.parse(input.definition);
  const name = z.string().trim().min(2).max(120).parse(input.name);
  const ch = input.marketingChannel ? z.enum(['email', 'whatsapp', 'sms']).parse(input.marketingChannel) : null;
  if (input.id) {
    const r = await tx`update engage.segments set name = ${name}, description = ${input.description ?? null}, definition = ${tx.json(def as never)}, marketing_channel = ${ch}
                       where id = ${input.id} and brand_id = ${c.brandId} and not is_system`;
    if (!r.count) throw new Error('Segment not found (built-in segments change through Settings thresholds)');
    await log(tx, c, 'segment.updated', 'segment', input.id);
    return input.id;
  }
  const [s] = await tx`insert into engage.segments (brand_id, name, description, definition, marketing_channel, created_by) values (${c.brandId}, ${name}, ${input.description ?? null}, ${tx.json(def as never)}, ${ch}, ${c.userId}) returning id`;
  await log(tx, c, 'segment.created', 'segment', s!.id);
  return s!.id as string;
}
export async function deleteSegment(tx: Tx, c: Ctx, id: string) {
  const r = await tx`delete from engage.segments where id = ${id} and brand_id = ${c.brandId} and not is_system`;
  if (!r.count) throw new Error('Segment not found or built in');
  await log(tx, c, 'segment.deleted', 'segment', id);
}

// ---------------------------------------------------------------------------
// Support tickets
// ---------------------------------------------------------------------------
const TicketIn = z.object({
  customerId: z.string().uuid().nullable().optional(), orderRef: z.string().trim().max(40).nullable().optional(),
  subject: z.string().trim().min(2).max(200), category: z.enum(Object.keys(CATEGORIES) as [Category, ...Category[]]),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'), channel: z.enum(['email', 'whatsapp', 'phone', 'instagram', 'facebook', 'web_chat', 'shopify', 'manual']).default('manual'),
  message: z.string().trim().min(1).max(5000), productSku: z.string().trim().max(60).nullable().optional(), assigneeId: z.string().uuid().nullable().optional(),
  evidenceUrl: z.string().trim().url().max(500).nullable().optional(),
});

/** Opens a ticket with the customer's message. Safety and health wording escalates immediately to a person. */
export async function createTicket(tx: Tx, c: Ctx, input: z.input<typeof TicketIn>): Promise<{ id: string; code: string; escalated: boolean }> {
  const d = TicketIn.parse(input);
  const t = triage(d.category, `${d.subject} ${d.message}`, d.priority as Priority);
  let orderId: string | null = null, demoOrderId: string | null = null, customerId = d.customerId ?? null;
  if (d.orderRef) {
    const norm = d.orderRef.toLowerCase().replace(/[^a-z0-9]/g, '');
    const [o] = await tx`select o.id, l.customer_id from track.orders o left join engage.order_links l on l.order_id = o.id where o.brand_id = ${c.brandId} and o.order_number_normalized = ${norm} limit 1`;
    const [dmo] = o ? [] : await tx`select id, customer_id from engage.demo_orders where brand_id = ${c.brandId} and lower(regexp_replace(order_ref, '[^A-Za-z0-9]', '', 'g')) = ${norm} limit 1`;
    if (!o && !dmo) throw new Error(`Order ${d.orderRef} was not found`);
    orderId = o?.id ?? null; demoOrderId = dmo?.id ?? null;
    customerId = customerId ?? o?.customer_id ?? dmo?.customer_id ?? null;
  }
  if (customerId) { const [cu] = await tx`select 1 from engage.customers where id = ${customerId} and brand_id = ${c.brandId}`; if (!cu) throw new Error('Customer not found'); }
  const [{ code }] = await tx`select engage.next_code(${c.brandId}, 'ticket', 'TK', 4) as code` as unknown as [{ code: string }];
  const [b] = await tx`select is_demo from core.brands where id = ${c.brandId}`;
  const now = new Date();
  const [row] = await tx`insert into engage.tickets (brand_id, code, customer_id, order_id, demo_order_id, subject, category, priority, status, channel, product_sku, assignee_id, due_at, escalation_reason, is_demo, created_by)
    values (${c.brandId}, ${code}, ${customerId}, ${orderId}, ${demoOrderId}, ${d.subject}, ${t.category}, ${t.priority}, ${t.escalate ? 'escalated' : 'open'}, ${d.channel}, ${d.productSku ?? null},
            ${d.assigneeId ?? null}, ${dueAt(now, t.priority)}, ${t.escalate ? t.reasons.join('; ') : null}, ${Boolean(b?.is_demo)}, ${c.userId}) returning id`;
  await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body, evidence_url, author_id) values (${c.brandId}, ${row!.id}, 'inbound', ${d.message}, ${d.evidenceUrl ?? null}, ${c.userId})`;
  if (t.escalate) {
    await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body) values (${c.brandId}, ${row!.id}, 'internal',
      ${`Escalated automatically: ${t.reasons.join('; ')}. A person must review before any reply. Do not reassure the customer that the product is safe, do not give medical advice; collect batch/order details and photos and follow the safety procedure.`})`;
  }
  if (customerId) await refreshStats(tx, c.brandId, c.today);
  await log(tx, c, 'ticket.created', 'ticket', row!.id, { category: t.category, priority: t.priority, escalated: t.escalate });
  return { id: row!.id as string, code, escalated: t.escalate };
}

/** Logs a reply or an internal note. Replies are recorded here and sent by the agent through the customer's channel; the ERP does not send them. */
export async function addTicketMessage(tx: Tx, c: Ctx, input: { ticketId: string; direction: 'inbound' | 'outbound' | 'internal'; body: string; evidenceUrl?: string | null }) {
  const body = z.string().trim().min(1).max(5000).parse(input.body);
  const dir = z.enum(['inbound', 'outbound', 'internal']).parse(input.direction);
  const [t] = await tx`select id, status, category, priority, first_response_at, customer_id from engage.tickets where id = ${input.ticketId} and brand_id = ${c.brandId} for update`;
  if (!t) throw new Error('Ticket not found');
  await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body, evidence_url, author_id) values (${c.brandId}, ${t.id}, ${dir}, ${body}, ${input.evidenceUrl ?? null}, ${c.userId})`;
  if (dir === 'outbound' && !t.first_response_at) await tx`update engage.tickets set first_response_at = now() where id = ${t.id}`;
  if (dir === 'inbound') {
    const tri = triage(t.category, body, t.priority);
    if (['resolved', 'closed'].includes(t.status)) await tx`update engage.tickets set status = 'open', reopened_count = reopened_count + 1, resolved_at = null where id = ${t.id}`;
    if (tri.escalate && t.status !== 'escalated') await tx`update engage.tickets set status = 'escalated', priority = 'urgent', escalation_reason = ${tri.reasons.join('; ')} where id = ${t.id}`;
  }
  await log(tx, c, `ticket.message_${dir}`, 'ticket', t.id);
}

const StatusIn = z.object({ ticketId: z.string().uuid(), status: z.enum(['open', 'pending_customer', 'escalated', 'resolved', 'closed']), resolutionNotes: z.string().trim().max(2000).optional() });
export async function setTicketStatus(tx: Tx, c: Ctx, input: z.input<typeof StatusIn>) {
  const d = StatusIn.parse(input);
  const [t] = await tx`select status, category, approval_status, needs_approval from engage.tickets where id = ${d.ticketId} and brand_id = ${c.brandId} for update`;
  if (!t) throw new Error('Ticket not found');
  if (['resolved', 'closed'].includes(d.status)) {
    if (!d.resolutionNotes) throw new Error('Add resolution notes before resolving');
    if (t.needs_approval && t.approval_status === 'pending') throw new Error(`The ${t.needs_approval} request is still waiting for approval`);
  }
  if (t.category === 'safety_concern' && ['resolved', 'closed'].includes(d.status) && !(await canApprove(tx, c))) throw new Error('Only a support lead, CRM manager or admin can close a safety concern');
  const reopened = ['resolved', 'closed'].includes(t.status) && !['resolved', 'closed'].includes(d.status);
  await tx`update engage.tickets set status = ${d.status}, resolution_notes = coalesce(${d.resolutionNotes ?? null}, resolution_notes),
             resolved_at = case when ${d.status} in ('resolved', 'closed') then coalesce(resolved_at, now()) else null end,
             reopened_count = reopened_count + ${reopened ? 1 : 0} where id = ${d.ticketId}`;
  const [cu] = await tx`select customer_id from engage.tickets where id = ${d.ticketId}`;
  if (cu?.customer_id) await refreshStats(tx, c.brandId, c.today);
  await log(tx, c, 'ticket.status', 'ticket', d.ticketId, { status: d.status });
}

export async function assignTicket(tx: Tx, c: Ctx, ticketId: string, assigneeId: string | null) {
  if (assigneeId) { const [m] = await tx`select 1 from core.profiles p where p.id = ${assigneeId}`; if (!m) throw new Error('Team member not found'); }
  const r = await tx`update engage.tickets set assignee_id = ${assigneeId} where id = ${ticketId} and brand_id = ${c.brandId}`;
  if (!r.count) throw new Error('Ticket not found');
  await log(tx, c, 'ticket.assigned', 'ticket', ticketId, { assigneeId });
}

/** Records that a refund/replacement/compensation is requested. Engage never pays: Finance (Madvert Profit) books it after approval. */
export async function requestApproval(tx: Tx, c: Ctx, ticketId: string, kind: string) {
  const k = z.enum(['refund', 'replacement', 'compensation']).parse(kind);
  const r = await tx`update engage.tickets set needs_approval = ${k}, approval_status = 'pending' where id = ${ticketId} and brand_id = ${c.brandId}`;
  if (!r.count) throw new Error('Ticket not found');
  await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body, author_id) values (${c.brandId}, ${ticketId}, 'internal', ${`Requested approval for a ${k}.`}, ${c.userId})`;
  await log(tx, c, 'ticket.approval_requested', 'ticket', ticketId, { kind: k });
}
export async function decideApproval(tx: Tx, c: Ctx, ticketId: string, approve: boolean) {
  if (!c.userId) throw new Error('Only a person can approve');
  const [t] = await tx`select needs_approval, approval_status, created_by from engage.tickets where id = ${ticketId} and brand_id = ${c.brandId} for update`;
  if (!t?.needs_approval || t.approval_status !== 'pending') throw new Error('Nothing is waiting for approval');
  await tx`update engage.tickets set approval_status = ${approve ? 'approved' : 'rejected'}, approved_by = ${c.userId} where id = ${ticketId}`;
  await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body, author_id) values (${c.brandId}, ${ticketId}, 'internal',
    ${`${t.needs_approval} ${approve ? 'approved' : 'rejected'}. ${approve ? 'Finance books any refund or replacement in Madvert Profit / Shopify; Engage does not move money.' : ''}`}, ${c.userId})`;
  await log(tx, c, approve ? 'ticket.approved' : 'ticket.rejected', 'ticket', ticketId, { kind: t.needs_approval });
}

export async function setCsat(tx: Tx, c: Ctx, ticketId: string, score: number) {
  const s = z.number().int().min(1).max(5).parse(score);
  const r = await tx`update engage.tickets set csat = ${s} where id = ${ticketId} and brand_id = ${c.brandId} and status in ('resolved', 'closed')`;
  if (!r.count) throw new Error('CSAT can be recorded on resolved tickets only');
  await log(tx, c, 'ticket.csat', 'ticket', ticketId, { score: s });
}

// ---------------------------------------------------------------------------
// Privacy: Shopify customers/data_request and customers/redact, and staff erasure
// ---------------------------------------------------------------------------
/**
 * Erases a customer's personal data in Engage: contact details and masked values removed, name replaced by the code,
 * identity keys deleted (a future order starts a new record), notes and message bodies cleared, consent history
 * kept as anonymous rows (no personal data in them) and suppressions kept as hashes so the person is never marketed to.
 */
export async function redactCustomer(tx: Tx, c: Ctx, customerId: string) {
  const [cu] = await tx`select id, code, status from engage.customers where id = ${customerId} and brand_id = ${c.brandId} for update`;
  if (!cu) throw new Error('Customer not found');
  if (cu.status === 'redacted') return;
  await suppressCustomer(tx, c, customerId, 'all', 'redacted', 'Erasure request');
  await tx`delete from engage.customer_contacts where customer_id = ${customerId}`;
  await tx`delete from engage.identities where customer_id = ${customerId}`;
  await tx`delete from engage.customer_notes where customer_id = ${customerId}`;
  await tx`update engage.ticket_messages set body = '[redacted]', evidence_url = null where ticket_id in (select id from engage.tickets where customer_id = ${customerId})`;
  await tx`update engage.tickets set subject = '[redacted]', resolution_notes = null where customer_id = ${customerId}`;
  await tx`select set_config('engage.allow_erase', 'on', true)`;
  await tx`update engage.consent_events set evidence = null where customer_id = ${customerId}`;
  await tx`select set_config('engage.allow_erase', 'off', true)`;
  await tx`update engage.customers set display_name = code, first_name = null, city = null, province = null, email_masked = null, phone_last4 = null, tags = '{}',
             status = 'redacted', redacted_at = now() where id = ${customerId}`;
  await tx`delete from engage.customer_stats where customer_id = ${customerId}`;
  await log(tx, c, 'customer.redacted', 'customer', customerId);
}

/** Shopify privacy webhook (verified upstream). Records the request; for redact, erases matching Engage customers. */
export async function handleShopifyPrivacy(tx: Tx, brandId: string, topic: string, payload: Record<string, unknown>): Promise<number> {
  const [st] = await tx`select 1 from engage.settings where brand_id = ${brandId}`;
  if (!st) return 0;
  const cust = (payload.customer ?? {}) as Record<string, unknown>;
  const sid = cust.id !== undefined && cust.id !== null ? String(cust.id) : null;
  const eh = typeof cust.email === 'string' && cust.email ? emailHash(cust.email) : null;
  const ph = typeof cust.phone === 'string' && cust.phone ? phoneHash(cust.phone) : null;
  const kind = topic === 'customers/redact' ? 'redact' : 'data_request';
  const ids = (await tx`select distinct customer_id from engage.identities where brand_id = ${brandId} and ((kind = 'shopify_customer_id' and value = ${sid ?? ''})
             or (kind = 'email_hash' and value = ${eh ?? ''}) or (kind = 'phone_hash' and value = ${ph ?? ''}))`).map((r) => r.customer_id as string);
  const [req] = await tx`insert into engage.privacy_requests (brand_id, kind, source, shopify_customer_id, email_hash, phone_hash, status, affected_customers)
    values (${brandId}, ${kind}, 'shopify_webhook', ${sid}, ${eh}, ${ph}, ${ids.length ? (kind === 'redact' ? 'completed' : 'received') : 'no_match'}, ${ids.length}) returning id`;
  if (kind === 'redact') for (const id of ids) await redactCustomer(tx, { brandId, userId: null, today: new Date().toISOString().slice(0, 10) }, id);
  if (kind === 'redact') await tx`update engage.privacy_requests set completed_at = now() where id = ${req!.id}`;
  return ids.length;
}

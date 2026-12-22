'use server';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/core/auth';
import { asUser, type Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { engageAction, type Cap, type Ctx } from '@/modules/engage/access';
import { requireEngage, friendly } from '@/modules/engage/context';
import * as op from '@/modules/engage/operations';
import { seedEngageDemo, resetEngageDemo } from '@/modules/engage/demo';
import { syncFromTrack } from '@/modules/engage/sync';
import { refreshStats } from '@/modules/engage/stats';
import { FIELDS, type Field, type Group, type Rule } from '@/modules/engage/segments';
import { DEFAULT_RULES } from '@/modules/engage/rules';

type F = FormData;
const s = (f: F, k: string) => { const v = f.get(k); return v === null ? '' : String(v).trim(); };
const opt = (f: F, k: string) => s(f, k) || null;
const back = (path: string, kind: 'ok' | 'err', msg: string) => `${path.split('#')[0]}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`;
const tags = (f: F) => s(f, 'tags').split(',').map((t) => t.trim()).filter(Boolean);

/** Runs one Engage operation with the capability checked in the database; redirects back with a message. */
async function run(cap: Cap, path: string, ok: string, fn: (tx: Tx, ctx: Ctx) => Promise<unknown>, to?: (r: unknown) => string) {
  const staff = await requireEngage();
  let err: string | null = null, result: unknown;
  try { result = await engageAction(staff.userId, staff.brand.id, cap, (tx) => fn(tx, { brandId: staff.brand.id, userId: staff.userId, today: staff.today })); }
  catch (e) { err = friendly(e); }
  revalidatePath('/customers', 'layout');
  redirect(err ? back(path, 'err', err) : back(to ? to(result) : path, 'ok', ok));
}

// ---------------------------------------------------------------------------
// Setup and demo
// ---------------------------------------------------------------------------
export async function initializeAction() {
  const staff = await requireEngage({ allowUninitialized: true });
  let err: string | null = null;
  try {
    await engageAction(staff.userId, staff.brand.id, 'configure', async (tx) => {
      const [b] = await tx`select is_demo, currency from core.brands where id = ${staff.brand.id}`;
      await op.initializeEngage(tx, staff.brand.id, { isDemo: b!.is_demo, currency: b!.currency });
      await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'engage.initialized' });
    });
  } catch (e) { err = friendly(e); }
  redirect(err ? back('/customers/setup', 'err', err) : back('/customers/integrations', 'ok', 'Madvert Engage is ready. Run the first customer sync to build profiles from your Shopify orders.'));
}

/** Demo: added to the current brand when it is already a demo brand without Engage; otherwise a separate demo brand is created. */
export async function createDemoAction() {
  const staff = await requireStaff();
  const brand = staff.brand;
  if (!brand || !['owner', 'admin'].includes(brand.role)) redirect(back('/customers/setup', 'err', 'Only an owner or admin can create the demo workspace.'));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
  let err: string | null = null, id = brand!.id;
  try {
    const [cur] = await asUser(staff.userId, (tx) => tx`select b.is_demo, (select 1 from engage.settings e where e.brand_id = b.id) as engage from core.brands b where b.id = ${brand!.id}`);
    if (cur?.is_demo && !cur.engage) {
      await engageAction(staff.userId, id, 'configure', (tx) => seedEngageDemo(tx, { brandId: id, userId: staff.userId, today }));
    } else {
      id = randomUUID();
      await asUser(staff.userId, async (tx) => {
        await tx`insert into core.brands (id, organization_id, name, slug, currency, timezone, is_demo) values (${id}, ${brand!.organization_id}, 'Earthly Elementals — Engage Demo', ${'ee-engage-demo-' + id.slice(0, 6)}, 'PKR', 'Asia/Karachi', true)`;
        await tx`insert into track.notification_settings (brand_id) values (${id}) on conflict do nothing`;
        await tx`insert into track.brand_themes (brand_id) values (${id}) on conflict do nothing`;
        await audit(tx, { brandId: id, action: 'brand.created', details: { via: 'engage', demo: true } });
      });
      await engageAction(staff.userId, id, 'configure', (tx) => seedEngageDemo(tx, { brandId: id, userId: staff.userId, today }));
    }
  } catch (e) { err = friendly(e); }
  if (!err) (await cookies()).set('mt_brand', id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
  redirect(err ? back('/customers/setup', 'err', err) : back('/customers', 'ok', 'Demo workspace ready. Everything in it is fictional sample data.'));
}
export async function resetDemoAction() {
  await run('configure', '/customers/settings', 'Demo customer data rebuilt', async (tx, c) => { await resetEngageDemo(tx, c); await seedEngageDemo(tx, c); }, () => '/customers');
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------
export async function syncAction(f: F) {
  await run('configure', '/customers/integrations', 'Customer sync finished', (tx, c) => syncFromTrack(tx, c.brandId, c.today, { full: s(f, 'full') === '1' }));
}
export async function recalcAction() {
  await run('operate', '/customers/integrations', 'Customer figures recalculated', (tx, c) => refreshStats(tx, c.brandId, c.today));
}

// ---------------------------------------------------------------------------
// Customers
// ---------------------------------------------------------------------------
export async function createCustomerAction(f: F) {
  await run('operate', '/customers/list#new', 'Customer added', (tx, c) => op.createCustomer(tx, c, {
    name: s(f, 'name'), email: opt(f, 'email'), phone: opt(f, 'phone'), source: s(f, 'source') as never, language: (opt(f, 'language') as never) ?? null,
    city: opt(f, 'city'), country: opt(f, 'country'), tags: tags(f), isWholesale: s(f, 'wholesale') === 'on',
  }), (id) => `/customers/profile/${id}`);
}
export async function updateCustomerAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/profile/${id}`, 'Customer updated', (tx, c) => op.updateCustomer(tx, c, {
    id, name: s(f, 'name'), language: (opt(f, 'language') as never) ?? null, tags: tags(f), isWholesale: s(f, 'wholesale') === 'on', city: opt(f, 'city'),
  }));
}
export async function addNoteAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/profile/${id}`, 'Note added', (tx, c) => op.addNote(tx, c, id, s(f, 'body')));
}
export async function recordConsentAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/profile/${id}`, 'Consent recorded', (tx, c) => op.recordConsent(tx, c, {
    customerId: id, channel: s(f, 'channel') as never, status: s(f, 'status') as never, source: s(f, 'source') as never, evidence: s(f, 'evidence'),
  }));
}
export async function redactCustomerAction(f: F) {
  const id = s(f, 'id');
  if (s(f, 'confirm') !== 'ERASE') redirect(back(`/customers/profile/${id}`, 'err', 'Type ERASE to confirm the erasure.'));
  await run('configure', `/customers/profile/${id}`, 'Personal data erased; the customer stays suppressed from marketing', async (tx, c) => {
    await tx`insert into engage.privacy_requests (brand_id, kind, source, status, affected_customers, completed_at) values (${c.brandId}, 'staff_erasure', 'staff', 'completed', 1, now())`;
    await op.redactCustomer(tx, c, id);
  });
}

// ---------------------------------------------------------------------------
// Duplicates
// ---------------------------------------------------------------------------
export async function mergeAction(f: F) {
  await run('approve', '/customers/duplicates', 'Customers merged', (tx, c) => op.mergeCustomers(tx, c, s(f, 'survivor'), s(f, 'loser')));
}
export async function dismissDuplicateAction(f: F) {
  await run('approve', '/customers/duplicates', 'Marked as different people', (tx, c) => op.dismissCandidate(tx, c, s(f, 'id')));
}
export async function flagDuplicateAction(f: F) {
  await run('operate', '/customers/duplicates', 'Sent for review', (tx, c) => op.flagDuplicate(tx, c, s(f, 'a'), s(f, 'b'), s(f, 'reason') || 'Looks like the same person'));
}

// ---------------------------------------------------------------------------
// Segments: up to 3 groups × 4 conditions from the builder form
// ---------------------------------------------------------------------------
function definitionFrom(f: F): Group {
  const groups: Group[] = [];
  for (let g = 0; g < 3; g++) {
    const rules: Rule[] = [];
    for (let r = 0; r < 4; r++) {
      const field = s(f, `g${g}r${r}field`) as Field;
      if (!field || !(field in FIELDS)) continue;
      const opv = s(f, `g${g}r${r}op`) as Rule['op'];
      const raw = s(f, `g${g}r${r}value`);
      const t = FIELDS[field].type;
      if (!['is_true', 'is_false'].includes(opv) && raw === '') throw new Error(`Enter a value for "${FIELDS[field].label}"`);
      rules.push({ field, op: opv, value: (t === 'number' || t === 'money') && opv !== 'in' ? Number(raw) : raw });
    }
    if (rules.length) groups.push({ match: s(f, `g${g}match`) === 'any' ? 'any' : 'all', rules });
  }
  if (!groups.length) throw new Error('Add at least one condition');
  return groups.length === 1 ? groups[0]! : { match: s(f, 'outer') === 'any' ? 'any' : 'all', rules: groups };
}
export async function saveSegmentAction(f: F) {
  const id = opt(f, 'id');
  await run('operate', id ? `/customers/segments/${id}` : '/customers/segments#new', id ? 'Segment saved' : 'Segment created', (tx, c) =>
    op.saveSegment(tx, c, { id: id ?? undefined, name: s(f, 'name'), description: opt(f, 'description') ?? undefined, definition: definitionFrom(f), marketingChannel: opt(f, 'channel') }),
  (r) => `/customers/segments/${r as string}`);
}
export async function deleteSegmentAction(f: F) {
  await run('operate', '/customers/segments', 'Segment deleted', (tx, c) => op.deleteSegment(tx, c, s(f, 'id')));
}

// ---------------------------------------------------------------------------
// Tickets
// ---------------------------------------------------------------------------
export async function createTicketAction(f: F) {
  await run('operate', '/customers/tickets#new', 'Ticket opened', (tx, c) => op.createTicket(tx, c, {
    customerId: opt(f, 'customerId'), orderRef: opt(f, 'orderRef'), subject: s(f, 'subject'), category: s(f, 'category') as never, priority: (opt(f, 'priority') ?? 'normal') as never,
    channel: (opt(f, 'channel') ?? 'manual') as never, message: s(f, 'message'), productSku: opt(f, 'sku'), assigneeId: opt(f, 'assignee'), evidenceUrl: opt(f, 'evidence'),
  }), (r) => `/customers/tickets/${(r as { id: string }).id}`);
}
export async function ticketMessageAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/tickets/${id}`, s(f, 'direction') === 'outbound' ? 'Reply logged' : 'Added', (tx, c) => op.addTicketMessage(tx, c, { ticketId: id, direction: s(f, 'direction') as never, body: s(f, 'body'), evidenceUrl: opt(f, 'evidence') }));
}
export async function ticketStatusAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/tickets/${id}`, 'Ticket updated', (tx, c) => op.setTicketStatus(tx, c, { ticketId: id, status: s(f, 'status') as never, resolutionNotes: opt(f, 'notes') ?? undefined }));
}
export async function ticketAssignAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/tickets/${id}`, 'Assigned', (tx, c) => op.assignTicket(tx, c, id, opt(f, 'assignee')));
}
export async function ticketApprovalRequestAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/tickets/${id}`, 'Approval requested', (tx, c) => op.requestApproval(tx, c, id, s(f, 'kind')));
}
export async function ticketDecideAction(f: F) {
  const id = s(f, 'id');
  await run('approve', `/customers/tickets/${id}`, 'Decision recorded', (tx, c) => op.decideApproval(tx, c, id, s(f, 'decision') === 'approve'));
}
export async function ticketCsatAction(f: F) {
  const id = s(f, 'id');
  await run('operate', `/customers/tickets/${id}`, 'Satisfaction recorded', (tx, c) => op.setCsat(tx, c, id, Number(s(f, 'csat'))));
}

// ---------------------------------------------------------------------------
// Consent, settings, roles
// ---------------------------------------------------------------------------
export async function addSuppressionAction(f: F) {
  await run('operate', '/customers/consent', 'Added to the suppression list', (tx, c) => op.addSuppression(tx, c, { channel: s(f, 'channel'), value: s(f, 'value'), reason: s(f, 'reason'), note: opt(f, 'note') ?? undefined }));
}
export async function removeSuppressionAction(f: F) {
  await run('approve', '/customers/consent', 'Suppression removed', (tx, c) => op.removeSuppression(tx, c, s(f, 'id')));
}
export async function rulesAction(f: F) {
  const n = (k: string, d: number) => (s(f, k) === '' ? d : Number(s(f, k)));
  const money = (k: string, d: number) => (s(f, k) === '' ? d : Math.round(Number(s(f, k).replace(/,/g, '')) * 100));
  const list = (k: string, d: number[], m = 1) => (s(f, k) ? s(f, k).split(',').map((x) => Math.round(Number(x.replace(/[^0-9.]/g, '')) * m)) : d);
  const R = DEFAULT_RULES;
  await run('configure', '/customers/settings', 'Thresholds saved and customer figures recalculated', (tx, c) => op.updateRules(tx, c, {
    newCustomerDays: n('newCustomerDays', R.newCustomerDays), vipMinOrders: n('vipMinOrders', R.vipMinOrders), vipMinRevenueMinor: money('vipMinRevenue', R.vipMinRevenueMinor),
    highValueMinRevenueMinor: money('highValueMinRevenue', R.highValueMinRevenueMinor), atRiskFactor: n('atRiskFactor', R.atRiskFactor), atRiskMinDays: n('atRiskMinDays', R.atRiskMinDays),
    inactiveDays: n('inactiveDays', R.inactiveDays), winbackMinDays: n('winbackMinDays', R.winbackMinDays), winbackMaxDays: n('winbackMaxDays', R.winbackMaxDays),
    recentlyDeliveredDays: n('recentlyDeliveredDays', R.recentlyDeliveredDays), replenishWindowDays: n('replenishWindowDays', R.replenishWindowDays),
    minIntervalSamples: n('minIntervalSamples', R.minIntervalSamples), opportunityConversionPct: n('opportunityConversionPct', R.opportunityConversionPct),
    rfm: { recencyDays: list('rfmRecency', R.rfm.recencyDays), frequency: list('rfmFrequency', R.rfm.frequency), monetaryMinor: list('rfmMonetary', R.rfm.monetaryMinor, 100) },
  }));
}
export async function safetyAction(f: F) {
  await run('configure', '/customers/settings', 'Safety settings saved', (tx, c) => op.setSafety(tx, c, { emergencyStop: s(f, 'stop') === 'on', aiEnabled: s(f, 'ai') === 'on' }));
}
export async function grantRoleAction(f: F) {
  await run('configure', '/customers/settings', 'Role granted', (tx, c) => op.grantRole(tx, c, s(f, 'email'), s(f, 'role')));
}
export async function revokeRoleAction(f: F) {
  await run('configure', '/customers/settings', 'Role removed', (tx, c) => op.revokeRole(tx, c, s(f, 'userId'), s(f, 'role')));
}

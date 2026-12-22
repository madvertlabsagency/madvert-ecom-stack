import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, asSystem, asUser, makeTenant, restOrder } from './helpers';
import { engageAction } from '@/modules/engage/access';
import * as E from '@/modules/engage/operations';
import { syncFromTrack } from '@/modules/engage/sync';
import { loadFacts, segmentsWithCounts, dashboard, profile } from '@/modules/engage/queries';
import { seedEngageDemo, resetEngageDemo } from '@/modules/engage/demo';
import { members, systemSegments } from '@/modules/engage/segments';
import { DEFAULT_RULES } from '@/modules/engage/rules';
import { upsertShopifyOrder } from '@/modules/track/shopify/sync';
import { orderFromRest } from '@/modules/track/shopify/mapping';

const TODAY = '2026-12-16';
type T = { orgId: string; brandId: string; userId: string };
let L: T, D: T;
const ctx = (t: T) => ({ brandId: t.brandId, userId: t.userId, today: TODAY });

async function order(t: T, over: Record<string, unknown>) {
  await asSystem((tx) => upsertShopifyOrder(tx, t.brandId, null, orderFromRest(restOrder(over))));
}

beforeAll(async () => {
  L = await makeTenant('EE Engage Live');
  D = await makeTenant('EE Engage Demo');
  await asSystem(async (tx) => {
    await E.initializeEngage(tx, L.brandId);
    await tx`update core.brands set is_demo = true where id = ${D.brandId}`;
    await seedEngageDemo(tx, ctx(D));
  });
}, 120000);

describe('customer sync from Track orders', () => {
  it('links orders by Shopify id, then email, then phone; never by name', async () => {
    await order(L, { id: 1, name: '#1001', customer: { id: 555, first_name: 'Ayesha', email_marketing_consent: { state: 'subscribed' } }, email: 'ayesha@example.com', phone: '+923001234567', created_at: '2026-06-01T10:00:00+05:00', updated_at: '2026-06-01T10:00:00+05:00' });
    await order(L, { id: 2, name: '#1002', customer: { id: 555, first_name: 'Ayesha' }, email: 'ayesha@example.com', phone: '+923001234567', created_at: '2026-07-15T10:00:00+05:00', updated_at: '2026-07-15T10:00:00+05:00' });
    // Guest checkout, same email, no Shopify customer id -> same person by email
    await order(L, { id: 3, name: '#1003', customer: null, email: 'AYESHA@example.com ', phone: null, created_at: '2026-09-01T10:00:00+05:00', updated_at: '2026-09-01T10:00:00+05:00' });
    // Same first name, different contact -> a different customer
    await order(L, { id: 4, name: '#1004', customer: { id: 777, first_name: 'Ayesha' }, email: 'other.ayesha@example.com', phone: '+923339998877', created_at: '2026-11-01T10:00:00+05:00', updated_at: '2026-11-01T10:00:00+05:00' });
    const r = await asSystem((tx) => syncFromTrack(tx, L.brandId, TODAY));
    expect(r.linked).toBe(4);
    expect(r.created).toBe(2);
    await asSystem(async (tx) => {
      const rows = await tx`select c.code, count(l.*)::int as n from engage.customers c join engage.order_links l on l.customer_id = c.id where c.brand_id = ${L.brandId} group by c.code order by c.code`;
      expect(rows.map((x) => x.n)).toEqual([3, 1]);
      const [s] = await tx`select s.valid_orders, s.lifecycle from engage.customer_stats s join engage.customers c on c.id = s.customer_id where c.code = 'CU-00001' and c.brand_id = ${L.brandId}`;
      expect(s!.valid_orders).toBe(3);
      const [cons] = await tx`select status, source from engage.consent_current where brand_id = ${L.brandId} and channel = 'email' and customer_id = (select id from engage.customers where code = 'CU-00001' and brand_id = ${L.brandId})`;
      expect(cons).toMatchObject({ status: 'granted', source: 'shopify' });
    });
    // Idempotent
    const again = await asSystem((tx) => syncFromTrack(tx, L.brandId, TODAY));
    expect(again.created).toBe(0);
    expect(again.linked).toBe(0);
  });

  it('turns a shared key between two customers into a merge candidate instead of merging', async () => {
    // Shopify customer 888 uses Ayesha's phone number (family phone): matched by Shopify id first, so it is a new customer
    await order(L, { id: 5, name: '#1005', customer: { id: 888, first_name: 'Bilal' }, email: 'bilal@example.com', phone: '+923001234567', created_at: '2026-12-01T10:00:00+05:00', updated_at: '2026-12-01T10:00:00+05:00' });
    await asSystem((tx) => syncFromTrack(tx, L.brandId, TODAY));
    await asSystem(async (tx) => {
      const [m] = await tx`select reason, status from engage.merge_candidates where brand_id = ${L.brandId}`;
      expect(m).toMatchObject({ status: 'pending' });
      expect(m!.reason).toContain('phone');
      const [n] = await tx`select count(*)::int as n from engage.customers where brand_id = ${L.brandId} and status = 'active'`;
      expect(n!.n).toBe(3);
    });
  });

  it('refuses to sync a demo brand', async () => {
    await expect(asSystem((tx) => syncFromTrack(tx, D.brandId, TODAY))).rejects.toThrow(/Demo/);
  });
});

describe('consent and suppression', () => {
  it('excludes withdrawn and suppressed customers from marketing segments', async () => {
    const id = await engageAction(L.userId, L.brandId, 'operate', async (tx) => (await tx`select id from engage.customers where brand_id = ${L.brandId} and code = 'CU-00001'`)[0]!.id as string);
    await engageAction(L.userId, L.brandId, 'operate', async (tx) => {
      const before = await loadFacts(tx, L.brandId, TODAY, DEFAULT_RULES);
      const seg = systemSegments(DEFAULT_RULES).find((s) => s.key === 'email_consent')!;
      expect(members(before, seg.definition, 'email').included.map((c) => c.id)).toContain(id);
      await E.recordConsent(tx, ctx(L), { customerId: id, channel: 'email', status: 'withdrawn', source: 'customer_request', evidence: 'Asked on WhatsApp, ticket TK-0001' });
      const after = await loadFacts(tx, L.brandId, TODAY, DEFAULT_RULES);
      expect(members(after, seg.definition, 'email').included.map((c) => c.id)).not.toContain(id);
      expect(after.find((c) => c.id === id)!.suppressed.email).toBe(true);
    });
    // Granting again is blocked while the suppression exists
    await expect(engageAction(L.userId, L.brandId, 'operate', (tx) => E.recordConsent(tx, ctx(L), { customerId: id, channel: 'email', status: 'granted', source: 'staff', evidence: 'Said yes on call' }))).rejects.toThrow(/suppression/);
    // A later Shopify order saying "subscribed" does not lift the suppression
    await order(L, { id: 6, name: '#1006', customer: { id: 555, first_name: 'Ayesha', email_marketing_consent: { state: 'subscribed' } }, email: 'ayesha@example.com', created_at: '2026-12-10T10:00:00+05:00', updated_at: '2026-12-10T10:00:00+05:00' });
    await asSystem((tx) => syncFromTrack(tx, L.brandId, TODAY));
    await asSystem(async (tx) => {
      const facts = await loadFacts(tx, L.brandId, TODAY, DEFAULT_RULES);
      expect(facts.find((c) => c.id === id)!.suppressed.email).toBe(true);
    });
  });

  it('keeps the consent ledger append-only', async () => {
    await expect(asSystem((tx) => tx`update engage.consent_events set status = 'granted' where brand_id = ${L.brandId}`)).rejects.toThrow(/append-only/);
  });
});

describe('merging', () => {
  it('needs a person, moves orders and identities, and keeps the loser as merged', async () => {
    const [a, b] = await asSystem(async (tx) => (await tx`select a_id, b_id from engage.merge_candidates where brand_id = ${L.brandId} and status = 'pending'`).map((r) => [r.a_id, r.b_id])[0]!);
    await expect(asSystem((tx) => E.mergeCustomers(tx, { brandId: L.brandId, userId: null, today: TODAY }, a, b))).rejects.toThrow(/person/);
    await engageAction(L.userId, L.brandId, 'approve', (tx) => E.mergeCustomers(tx, ctx(L), a, b));
    await asSystem(async (tx) => {
      const [loser] = await tx`select status, merged_into from engage.customers where id = ${b}`;
      expect(loser).toMatchObject({ status: 'merged', merged_into: a });
      const [n] = await tx`select count(*)::int as n from engage.order_links where customer_id = ${b}`;
      expect(n!.n).toBe(0);
      const [m] = await tx`select status from engage.merge_candidates where a_id = ${a} and b_id = ${b}`;
      expect(m!.status).toBe('merged');
    });
  });
});

describe('support tickets', () => {
  it('escalates safety wording in English and Roman Urdu and blocks closing without a lead', async () => {
    const agent = await addMember(L.orgId, 'support');
    const t1 = await engageAction(agent, L.brandId, 'operate', (tx) => E.createTicket(tx, { ...ctx(L), userId: agent }, { orderRef: '#1004', subject: 'Question', category: 'general', message: 'Mujhe ulti aur chakkar aa rahe hain' }));
    expect(t1.escalated).toBe(true);
    const t2 = await engageAction(agent, L.brandId, 'operate', (tx) => E.createTicket(tx, { ...ctx(L), userId: agent }, { subject: 'Multiple jars', category: 'general', message: 'Can I order multiple jars?' }));
    expect(t2.escalated).toBe(false);
    await asSystem(async (tx) => {
      const [t] = await tx`select status, priority, customer_id from engage.tickets where id = ${t1.id}`;
      expect(t).toMatchObject({ status: 'escalated', priority: 'urgent' });
      expect(t!.customer_id).not.toBeNull(); // linked through the order
    });
    const safety = await engageAction(agent, L.brandId, 'operate', (tx) => E.createTicket(tx, { ...ctx(L), userId: agent }, { subject: 'Rash', category: 'safety_concern', message: 'rash after use' }));
    await expect(engageAction(agent, L.brandId, 'operate', (tx) => E.setTicketStatus(tx, { ...ctx(L), userId: agent }, { ticketId: safety.id, status: 'resolved', resolutionNotes: 'done' }))).rejects.toThrow(/support lead/);
    await engageAction(L.userId, L.brandId, 'operate', (tx) => E.setTicketStatus(tx, ctx(L), { ticketId: safety.id, status: 'resolved', resolutionNotes: 'Reviewed by owner, batch checked' }));
  });

  it('tracks first response, refuses to resolve while a refund waits for approval', async () => {
    const t = await engageAction(L.userId, L.brandId, 'operate', (tx) => E.createTicket(tx, ctx(L), { subject: 'Refund', category: 'refund_request', message: 'Please refund' }));
    await engageAction(L.userId, L.brandId, 'operate', async (tx) => {
      await E.addTicketMessage(tx, ctx(L), { ticketId: t.id, direction: 'outbound', body: 'We are checking.' });
      await E.requestApproval(tx, ctx(L), t.id, 'refund');
    });
    await expect(engageAction(L.userId, L.brandId, 'operate', (tx) => E.setTicketStatus(tx, ctx(L), { ticketId: t.id, status: 'resolved', resolutionNotes: 'x' }))).rejects.toThrow(/approval/);
    await engageAction(L.userId, L.brandId, 'approve', (tx) => E.decideApproval(tx, ctx(L), t.id, true));
    await asSystem(async (tx) => {
      const [r] = await tx`select first_response_at, approval_status from engage.tickets where id = ${t.id}`;
      expect(r!.first_response_at).not.toBeNull();
      expect(r!.approval_status).toBe('approved');
    });
  });
});

describe('access and brand isolation', () => {
  it('hides other brands and keeps contact details from viewers', async () => {
    const viewer = await addMember(L.orgId, 'viewer');
    await asUser(viewer, async (tx) => {
      const [n] = await tx`select count(*)::int as n from engage.customers where brand_id = ${L.brandId}`;
      expect(n!.n).toBeGreaterThan(0);
      const [c] = await tx`select count(*)::int as n from engage.customer_contacts`;
      expect(c!.n).toBe(0);
      const [o] = await tx`select count(*)::int as n from engage.customers where brand_id = ${D.brandId}`;
      expect(o!.n).toBe(0);
    });
    await expect(engageAction(viewer, L.brandId, 'operate', async () => 1)).rejects.toThrow(/permission/);
    await expect(engageAction(L.userId, D.brandId, 'read', async () => 1)).rejects.toThrow(/permission/);
    const support = await addMember(L.orgId, 'support');
    await asUser(support, async (tx) => {
      const [c] = await tx`select count(*)::int as n from engage.customer_contacts where brand_id = ${L.brandId}`;
      expect(c!.n).toBeGreaterThan(0);
    });
    // No direct writes for staff
    await expect(asUser(L.userId, (tx) => tx`update engage.customers set display_name = 'x' where brand_id = ${L.brandId}`)).rejects.toThrow(/permission denied/);
  });

  it('refuses demo orders in a live brand', async () => {
    await expect(asSystem(async (tx) => {
      const [c] = await tx`select id from engage.customers where brand_id = ${L.brandId} limit 1`;
      await tx`insert into engage.demo_orders (brand_id, customer_id, order_ref, placed_at, status, total_minor) values (${L.brandId}, ${c!.id}, 'X', now(), 'delivered', 1)`;
    })).rejects.toThrow(/demo brand/);
  });
});

describe('privacy', () => {
  it('erases a customer on Shopify customers/redact and keeps them suppressed', async () => {
    const n = await asSystem((tx) => E.handleShopifyPrivacy(tx, L.brandId, 'customers/redact', { customer: { id: 777, email: 'other.ayesha@example.com' } }));
    expect(n).toBe(1);
    await asSystem(async (tx) => {
      const [c] = await tx`select status, display_name, code, email_masked from engage.customers where id = (select customer_id from engage.order_links l join track.orders o on o.id = l.order_id where o.order_number = '#1004' and o.brand_id = ${L.brandId})`;
      expect(c!.status).toBe('redacted');
      expect(c!.display_name).toBe(c!.code);
      expect(c!.email_masked).toBeNull();
      const [s] = await tx`select count(*)::int as n from engage.suppressions where brand_id = ${L.brandId} and reason = 'redacted'`;
      expect(s!.n).toBeGreaterThan(0);
      const [ct] = await tx`select count(*)::int as n from engage.ticket_messages m join engage.tickets t on t.id = m.ticket_id join engage.customers c on c.id = t.customer_id
                            where c.brand_id = ${L.brandId} and c.status = 'redacted' and m.body <> '[redacted]'`;
      expect(ct!.n).toBe(0);
    });
  });
});

describe('demo workspace', () => {
  it('has 150+ fictional customers with consistent orders, segments and tickets', async () => {
    await asSystem(async (tx) => {
      const [c] = await tx`select count(*)::int as n from engage.customers where brand_id = ${D.brandId}`;
      expect(c!.n).toBeGreaterThanOrEqual(150);
      const [bad] = await tx`select count(*)::int as n from engage.customer_contacts where brand_id = ${D.brandId} and (email not like '%@demo.invalid' or phone not like '+920000000%')`;
      expect(bad!.n).toBe(0);
      const lc = await tx`select lifecycle, count(*)::int as n from engage.customer_stats where brand_id = ${D.brandId} group by 1`;
      const by = Object.fromEntries(lc.map((r) => [r.lifecycle, r.n]));
      for (const k of ['new', 'returning', 'vip', 'at_risk', 'inactive', 'prospect']) expect(by[k] ?? 0).toBeGreaterThan(0);
      const [mc] = await tx`select count(*)::int as n from engage.merge_candidates where brand_id = ${D.brandId} and status = 'pending'`;
      expect(mc!.n).toBe(1); // the WhatsApp/Shopify pair; the same-name pair is not flagged
      const [esc] = await tx`select count(*)::int as n from engage.tickets where brand_id = ${D.brandId} and status = 'escalated'`;
      expect(esc!.n).toBeGreaterThanOrEqual(2);
      const facts = await loadFacts(tx, D.brandId, TODAY, DEFAULT_RULES);
      const segs = await segmentsWithCounts(tx, D.brandId, facts, DEFAULT_RULES, 350000);
      expect(segs.find((s) => s.key === 'vip')!.size).toBeGreaterThan(5);
      expect(segs.find((s) => s.key === 'winback')!.excludedNoConsent).toBeGreaterThan(0);
      const d = await dashboard(tx, D.brandId, TODAY, '2026-11-17', TODAY);
      expect(d.ov.customers).toBeGreaterThan(140);
      expect(d.ov.repeatRate).toBeGreaterThan(0.2);
      expect(d.support.escalated).toBeGreaterThanOrEqual(2);
      const vip = facts.find((f) => f.isVip)!;
      const p = await profile(tx, D.brandId, vip.id, false);
      expect(p!.contact).toBeNull();
      expect(p!.orders.length).toBeGreaterThanOrEqual(4);
    });
  });

  it('resets and rebuilds only in a demo brand', async () => {
    await expect(asSystem((tx) => resetEngageDemo(tx, ctx(L)))).rejects.toThrow(/demo/);
    const r = await asSystem(async (tx) => { await resetEngageDemo(tx, ctx(D)); return seedEngageDemo(tx, ctx(D)); });
    expect(r.customers).toBeGreaterThanOrEqual(150);
  });
});

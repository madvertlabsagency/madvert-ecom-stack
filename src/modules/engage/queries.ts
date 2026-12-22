/** Read models for Engage pages. Contact details are loaded only when the caller passes withContact (cap 'contact'). */
import type { Tx } from '@/core/db';
import { daysBetween, overview, cohorts, productRepurchase, opportunity, type CustomerStats, type Lifecycle, type OrderRow } from './metrics';
import { loadOrders } from './commerce';
import type { Rules } from './rules';
import { members, systemSegments, GroupSchema, type CustomerFacts, type ConsentState, type Group } from './segments';
import { COMPLAINT_CATEGORIES, supportMetrics, type TicketTimes } from './support';

const CH = ['email', 'whatsapp', 'sms'] as const;

/** Every customer of the brand as segment facts (one query per table, evaluated in memory). */
export async function loadFacts(tx: Tx, brandId: string, today: string, rules: Rules): Promise<CustomerFacts[]> {
  const rows = await tx`
    select c.id, c.code, c.display_name, c.status, c.tags, c.country, c.city, c.acquisition_source, c.is_wholesale,
           s.lifecycle, s.rfm_segment, s.r_score, s.f_score, s.m_score, s.valid_orders, s.revenue_minor::bigint as revenue, s.first_order_at::text as first_day,
           s.last_order_at::text as last_day, s.last_delivered_at::text as dday, s.expected_next_on::text as next_on, s.avg_interval_days::float8 as interval, s.risk_score, s.skus
      from engage.customers c left join engage.customer_stats s on s.customer_id = c.id
     where c.brand_id = ${brandId} and c.status = 'active' order by c.code`;
  const consent = await tx`select customer_id, channel, status from engage.consent_current where brand_id = ${brandId}`;
  const supp = await tx`
    select distinct i.customer_id, s.channel from engage.suppressions s
      join engage.identities i on i.brand_id = s.brand_id and i.value = s.value_hash and ((s.channel = 'email' and i.kind = 'email_hash') or (s.channel in ('whatsapp', 'sms') and i.kind = 'phone_hash') or s.channel = 'all')
     where s.brand_id = ${brandId}
    union select customer_id, channel from engage.suppressions where brand_id = ${brandId} and customer_id is not null`;
  const tickets = await tx`select customer_id, count(*)::int as open, count(*) filter (where category = any(${COMPLAINT_CATEGORIES}))::int as complaints
    from engage.tickets where brand_id = ${brandId} and customer_id is not null and status not in ('resolved', 'closed') group by customer_id`;
  const cMap = new Map<string, Record<string, ConsentState>>();
  for (const r of consent) { if (!cMap.has(r.customer_id)) cMap.set(r.customer_id, {}); cMap.get(r.customer_id)![r.channel] = r.status; }
  const sMap = new Map<string, Set<string>>();
  for (const r of supp) { if (!sMap.has(r.customer_id)) sMap.set(r.customer_id, new Set()); sMap.get(r.customer_id)!.add(r.channel); }
  const tMap = new Map(tickets.map((r) => [r.customer_id as string, r]));
  const vipRev = rules.vipMinRevenueMinor;
  return rows.map((r) => {
    const con = cMap.get(r.id) ?? {}; const sup = sMap.get(r.id) ?? new Set();
    const valid = Number(r.valid_orders ?? 0), rev = Number(r.revenue ?? 0);
    return {
      id: r.id, code: r.code, name: r.display_name, status: r.status, lifecycle: (r.lifecycle ?? 'prospect') as Lifecycle, rfmSegment: r.rfm_segment, r: r.r_score, f: r.f_score, m: r.m_score,
      validOrders: valid, revenueMinor: rev,
      daysSinceLastOrder: r.last_day ? daysBetween(r.last_day, today) : null, daysSinceFirstOrder: r.first_day ? daysBetween(r.first_day, today) : null,
      daysSinceDelivery: r.dday ? daysBetween(r.dday, today) : null, replenishmentDueInDays: r.next_on ? daysBetween(today, r.next_on) : null,
      avgIntervalDays: r.interval ?? null, riskScore: r.risk_score, skus: r.skus ?? [], tags: r.tags ?? [], country: r.country, city: r.city,
      acquisitionSource: r.acquisition_source, isWholesale: r.is_wholesale, isVip: valid > 0 && (valid >= rules.vipMinOrders || (vipRev > 0 && rev >= vipRev)),
      consent: Object.fromEntries(CH.map((c) => [c, con[c] ?? 'unknown'])) as CustomerFacts['consent'],
      suppressed: Object.fromEntries(CH.map((c) => [c, sup.has(c) || sup.has('all')])) as CustomerFacts['suppressed'],
      openTickets: tMap.get(r.id)?.open ?? 0, openComplaints: tMap.get(r.id)?.complaints ?? 0,
    };
  });
}

/** Creates or refreshes the built-in segments with the current thresholds. */
export async function ensureSystemSegments(tx: Tx, brandId: string, rules: Rules) {
  for (const s of systemSegments(rules)) {
    await tx`insert into engage.segments (brand_id, key, name, description, definition, marketing_channel, is_system)
             values (${brandId}, ${s.key}, ${s.name}, ${s.description}, ${tx.json(s.definition as never)}, ${s.marketing_channel}, true)
             on conflict (brand_id, key) where key is not null do update set name = excluded.name, description = excluded.description, definition = excluded.definition, marketing_channel = excluded.marketing_channel`;
  }
}

export interface SegmentView { id: string; key: string | null; name: string; description: string | null; is_system: boolean; marketing_channel: 'email' | 'whatsapp' | 'sms' | null; definition: Group; size: number; excludedNoConsent: number; revenueMinor: number; opportunityMinor: number | null }

/** All segments with live size, lifetime revenue and an estimated opportunity (size × segment AOV × conversion %). */
export async function segmentsWithCounts(tx: Tx, brandId: string, facts: CustomerFacts[], rules: Rules, aovMinor: number | null): Promise<SegmentView[]> {
  const segs = await tx`select id, key, name, description, is_system, marketing_channel, definition from engage.segments where brand_id = ${brandId} order by is_system desc, name`;
  const out: SegmentView[] = [];
  for (const s of segs) {
    const def = GroupSchema.safeParse(s.definition);
    if (!def.success) continue;
    const m = members(facts, def.data, s.marketing_channel);
    out.push({ id: s.id, key: s.key, name: s.name, description: s.description, is_system: s.is_system, marketing_channel: s.marketing_channel, definition: def.data,
      size: m.included.length, excludedNoConsent: m.excludedNoConsent, revenueMinor: m.included.reduce((a, c) => a + c.revenueMinor, 0),
      opportunityMinor: opportunity(m.included.length, aovMinor, rules.opportunityConversionPct) });
    await tx`update engage.segments set last_count = ${m.included.length}, last_counted_at = now() where id = ${s.id}`;
  }
  return out;
}

export async function dashboard(tx: Tx, brandId: string, today: string, from: string, to: string) {
  const orders = await loadOrders(tx, brandId);
  const statRows = await tx`select customer_id, lifecycle, valid_orders, revenue_minor::bigint as rev, risk_score from engage.customer_stats where brand_id = ${brandId}`;
  const [vipCfg] = await tx`select rules from engage.settings where brand_id = ${brandId}`;
  const { resolveRules } = await import('./rules');
  const rules = resolveRules(vipCfg?.rules);
  const stats = new Map<string, CustomerStats>(statRows.map((r) => [r.customer_id, { validOrders: r.valid_orders, revenueMinor: Number(r.rev), lifecycle: r.lifecycle,
    isVip: r.valid_orders > 0 && (r.valid_orders >= rules.vipMinOrders || (rules.vipMinRevenueMinor > 0 && Number(r.rev) >= rules.vipMinRevenueMinor)) } as CustomerStats]));
  const ov = overview(orders, stats, from, to);
  const tks = await tx<TicketTimes[]>`select created_at, first_response_at, resolved_at, csat, reopened_count, status, due_at, priority from engage.tickets where brand_id = ${brandId}`;
  const support = supportMetrics(tks, new Date());
  const [sync] = await tx`select last_sync_at from engage.settings where brand_id = ${brandId}`;
  const [lastRun] = await tx`select kind, status, finished_at, stats, error from engage.sync_runs where brand_id = ${brandId} order by started_at desc limit 1`;
  const highRisk = statRows.filter((r) => (r.risk_score ?? 0) >= 50 && r.valid_orders > 0).length;
  const otherCurrency = orders.filter((o) => o.totalMinor === null).length;
  return { ov, support, cohorts: cohorts(orders, today), products: productRepurchase(orders).slice(0, 8), sync: { lastSyncAt: sync?.last_sync_at as Date | null, lastRun }, highRisk, otherCurrency, orderSource: orders[0]?.source ?? null, ordersTotal: orders.length };
}

/** CAC and LTV:CAC from Madvert Growth's own engine when Growth is set up (read-only contract; never recomputed here). */
export async function growthCac(tx: Tx, brandId: string, from: string, to: string, today: string): Promise<{ cacMinor: number | null; spendMinor: number | null; available: boolean; reason?: string }> {
  const [g] = await tx`select 1 from growth.settings where brand_id = ${brandId}`;
  if (!g) return { cacMinor: null, spendMinor: null, available: false, reason: 'Madvert Growth is not set up for this brand' };
  try {
    const { commandCenter } = await import('@/modules/growth/engine');
    const cc = await commandCenter(tx, brandId, { from, to }, today);
    return { cacMinor: cc.cur.cac ?? null, spendMinor: cc.cur.adSpend ?? null, available: true };
  } catch (e) {
    return { cacMinor: null, spendMinor: null, available: false, reason: (e as Error).message.slice(0, 120) };
  }
}

export interface Profile {
  customer: Record<string, any>; contact: { email: string | null; phone: string | null } | null; stats: Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  orders: OrderRow[]; identities: { kind: string; source: string; created_at: Date }[]; consent: { channel: string; status: string; source: string; evidence: string | null; recorded_at: Date }[];
  consentHistory: { channel: string; status: string; source: string; evidence: string | null; recorded_at: Date }[]; suppressed: string[];
  notes: { id: string; body: string; author: string | null; created_at: Date }[]; tickets: Record<string, any>[]; candidates: Record<string, any>[]; shipments: Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  timeline: { at: string; kind: string; text: string; href?: string }[];
}

export async function profile(tx: Tx, brandId: string, id: string, withContact: boolean): Promise<Profile | null> {
  const [customer] = await tx`select c.*, m.code as merged_into_code from engage.customers c left join engage.customers m on m.id = c.merged_into where c.brand_id = ${brandId} and c.id = ${id}`;
  if (!customer) return null;
  const [contact] = withContact ? await tx`select email, phone from engage.customer_contacts where customer_id = ${id} and brand_id = ${brandId}` : [];
  const [stats] = await tx`select * from engage.customer_stats where customer_id = ${id}`;
  const orders = await loadOrders(tx, brandId, [id]);
  const identities = await tx`select kind, source, created_at from engage.identities where customer_id = ${id} order by created_at`;
  const consent = await tx`select channel, status, source, evidence, recorded_at from engage.consent_current where customer_id = ${id} order by channel`;
  const consentHistory = await tx`select channel, status, source, evidence, recorded_at from engage.consent_events where customer_id = ${id} order by recorded_at desc limit 50`;
  const supp = await tx`select distinct s.channel from engage.suppressions s left join engage.identities i on i.brand_id = s.brand_id and i.value = s.value_hash and i.customer_id = ${id}
                         where s.brand_id = ${brandId} and (s.customer_id = ${id} or i.id is not null)`;
  const notes = await tx`select n.id, n.body, p.email as author, n.created_at from engage.customer_notes n left join core.profiles p on p.id = n.author_id where n.customer_id = ${id} order by n.created_at desc`;
  const tickets = await tx`select id, code, subject, category, priority, status, created_at, resolved_at, csat from engage.tickets where customer_id = ${id} order by created_at desc`;
  const candidates = await tx`select m.id, m.reason, m.status, case when m.a_id = ${id} then b.code else a.code end as other_code, case when m.a_id = ${id} then m.b_id else m.a_id end as other_id
    from engage.merge_candidates m join engage.customers a on a.id = m.a_id join engage.customers b on b.id = m.b_id where (m.a_id = ${id} or m.b_id = ${id}) and m.status = 'pending'`;
  const shipments = orders.some((o) => o.source === 'track') ? await tx`
    select s.id, o.order_number, s.courier_name, s.current_status, s.current_status_at, s.delivery_attempts from engage.order_links l join track.orders o on o.id = l.order_id
      join track.shipments s on s.order_id = o.id where l.customer_id = ${id} order by s.created_at desc limit 30` : [];
  const timeline: Profile['timeline'] = [
    ...orders.map((o) => ({ at: o.day, kind: 'order', text: `Order ${o.ref}: ${o.lines.map((l) => `${l.qty}× ${l.title}`).join(', ') || 'items not available'} (${o.status.replace('_', ' ')})` })),
    ...orders.filter((o) => o.deliveredDay).map((o) => ({ at: o.deliveredDay!, kind: 'delivery', text: `Order ${o.ref} delivered` })),
    ...tickets.map((t) => ({ at: new Date(t.created_at).toISOString().slice(0, 10), kind: 'ticket', text: `${t.code}: ${t.subject} (${t.status})`, href: `/customers/tickets/${t.id}` })),
    ...consentHistory.map((c) => ({ at: new Date(c.recorded_at).toISOString().slice(0, 10), kind: 'consent', text: `${c.channel} marketing consent ${c.status} (${c.source})` })),
    ...notes.map((n) => ({ at: new Date(n.created_at).toISOString().slice(0, 10), kind: 'note', text: `Note: ${n.body.slice(0, 120)}` })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { customer, contact: contact ? { email: contact.email, phone: contact.phone } : null, stats: stats ?? null, orders, identities: identities as never, consent: consent as never,
    consentHistory: consentHistory as never, suppressed: supp.map((r) => r.channel as string), notes: notes as never, tickets, candidates, shipments, timeline };
}

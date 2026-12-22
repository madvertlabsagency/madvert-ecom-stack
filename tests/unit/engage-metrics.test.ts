import { describe, expect, it } from 'vitest';
import { cohorts, computeStats, opportunity, orderRevenue, overview, productIntervals, recencyScore, rfmSegment, scoreAsc, type OrderRow } from '@/modules/engage/metrics';
import { DEFAULT_RULES, resolveRules } from '@/modules/engage/rules';
import { evalGroup, marketingEligible, members, GroupSchema, type CustomerFacts } from '@/modules/engage/segments';
import { supportMetrics, triage } from '@/modules/engage/support';
import { resolve } from '@/modules/engage/sync';
import { toMinor } from '@/modules/engage/commerce';

const TODAY = '2026-12-16';
let n = 0;
const o = (customerId: string, day: string, status: OrderRow['status'] = 'delivered', total = 400000, sku = 'FG-SHJ-030', refund = 0): OrderRow =>
  ({ id: `o${++n}`, customerId, ref: `#${n}`, day, status, deliveredDay: status === 'delivered' ? day : null, isCod: true, totalMinor: total, refundMinor: refund, lines: [{ sku, title: sku, qty: 1 }], source: 'demo' });
const ctx = (extra: Partial<Parameters<typeof computeStats>[1]> = {}) => ({ today: TODAY, rules: DEFAULT_RULES, productInterval: new Map<string, number>(), ...extra });

describe('order revenue', () => {
  it('excludes cancelled and RTO orders and subtracts refunds', () => {
    expect(orderRevenue(o('a', '2026-01-01', 'cancelled'))).toBe(0);
    expect(orderRevenue(o('a', '2026-01-01', 'rto'))).toBe(0);
    expect(orderRevenue(o('a', '2026-01-01', 'delivered', 400000, 'X', 100000))).toBe(300000);
    expect(orderRevenue({ ...o('a', '2026-01-01'), totalMinor: null })).toBe(0);
  });
  it('parses decimal strings without floating point', () => {
    expect(toMinor('2999.50')).toBe(299950);
    expect(toMinor('0.07')).toBe(7);
    expect(toMinor('15')).toBe(1500);
  });
});

describe('customer stats', () => {
  it('computes intervals, RFM, VIP and an expected next order from the customer’s own gaps', () => {
    const s = computeStats(['2026-08-01', '2026-09-15', '2026-10-30', '2026-12-10'].map((d) => o('a', d)), ctx());
    expect(s.validOrders).toBe(4);
    expect(s.avgIntervalDays).toBe(43.7); // (45 + 45 + 41) ÷ 3
    expect(s.expectedNextOn).toBe('2027-01-23'); // 10 Dec + 44 days
    expect(s.isVip).toBe(true);
    expect(s.lifecycle).toBe('vip');
    expect([s.r, s.f]).toEqual([5, 3]);
    expect(s.riskScore).toBe(0);
  });
  it('marks a regular customer at risk once overdue, with the reason spelled out', () => {
    const s = computeStats(['2026-05-01', '2026-06-01', '2026-07-01'].map((d) => o('a', d)), ctx());
    expect(s.lifecycle).toBe('at_risk');
    expect(s.riskReasons[0]).toMatch(/usually orders every 31 days/);
  });
  it('one-time buyers: new inside the window, then at risk, then inactive', () => {
    expect(computeStats([o('a', '2026-11-20')], ctx()).lifecycle).toBe('new');
    expect(computeStats([o('a', '2026-09-01')], ctx()).lifecycle).toBe('at_risk');
    expect(computeStats([o('a', '2026-01-01')], ctx()).lifecycle).toBe('inactive');
  });
  it('a customer whose only order was cancelled is still a prospect', () => {
    const s = computeStats([o('a', '2026-12-01', 'cancelled')], ctx());
    expect(s.lifecycle).toBe('prospect');
    expect(s.cancelled).toBe(1);
  });
  it('uses the product’s observed median interval only with enough samples', () => {
    const orders = ['b', 'c', 'd', 'e', 'f'].flatMap((c, i) => [o(c, '2026-01-01', 'delivered', 1, 'GUM'), o(c, `2026-01-${String(29 + (i % 3)).padStart(2, '0')}`, 'delivered', 1, 'GUM')]);
    const iv = productIntervals(orders, 5);
    expect(iv.get('GUM')).toBe(29);
    expect(productIntervals(orders, 6).has('GUM')).toBe(false);
    const s = computeStats([o('z', '2026-12-01', 'delivered', 1, 'GUM')], ctx({ productInterval: iv }));
    expect(s.expectedNextOn).toBe('2026-12-30');
  });
  it('adds risk points for RTO, refunds and open complaints', () => {
    const s = computeStats([o('a', '2026-12-01', 'rto')], ctx({ openComplaints: 1 }));
    expect(s.riskReasons).toEqual(expect.arrayContaining(['Last order was returned to origin', '1 unresolved support ticket(s)']));
    expect(s.riskScore).toBe(30);
  });
});

describe('RFM scoring', () => {
  it('scores recency downwards and frequency/monetary upwards', () => {
    expect(recencyScore(10, [30, 60, 120, 240])).toBe(5);
    expect(recencyScore(300, [30, 60, 120, 240])).toBe(1);
    expect(scoreAsc(1, [2, 3, 5, 8])).toBe(1);
    expect(scoreAsc(8, [2, 3, 5, 8])).toBe(5);
  });
  it('names segments by documented rules', () => {
    expect(rfmSegment(5, 5, 5)).toBe('Champions');
    expect(rfmSegment(1, 5, 5)).toBe('Cannot lose');
    expect(rfmSegment(2, 3, 2)).toBe('At risk');
    expect(rfmSegment(5, 1, 1)).toBe('New');
    expect(rfmSegment(1, 1, 1)).toBe('Lost');
  });
  it('falls back to defaults for invalid stored rules', () => {
    expect(resolveRules({ vipMinOrders: 1 }).vipMinOrders).toBe(DEFAULT_RULES.vipMinOrders);
    expect(resolveRules({ inactiveDays: 365 }).inactiveDays).toBe(365);
    expect(resolveRules({ rfm: { recencyDays: [60, 30, 120, 240] } }).rfm.recencyDays).toEqual(DEFAULT_RULES.rfm.recencyDays);
  });
});

describe('brand overview and cohorts', () => {
  const orders = [o('a', '2026-10-01'), o('a', '2026-11-10'), o('b', '2026-11-20'), o('c', '2026-12-05', 'cancelled'), o('d', '2026-12-01', 'rto')];
  const stats = new Map(['a', 'b', 'c', 'd'].map((id) => [id, computeStats(orders.filter((x) => x.customerId === id), ctx())]));
  it('splits new and returning in a period and computes repeat rate and AOV', () => {
    const ov = overview(orders, stats, '2026-11-01', '2026-11-30');
    expect(ov.customers).toBe(3);               // c only cancelled
    expect(ov.repeatRate).toBeCloseTo(1 / 3);
    expect(ov.period.newCustomers).toBe(1);     // b
    expect(ov.period.returningCustomers).toBe(1); // a
    expect(ov.aovMinor).toBe(400000);
    expect(ov.avgDaysBetween).toBe(40);
  });
  it('flags immature cohort windows', () => {
    const cs = cohorts(orders, TODAY, [30, 60]);
    const oct = cs.find((c) => c.month === '2026-10')!;
    expect(oct.windows[1]).toMatchObject({ days: 60, rate: 1, mature: false });  // Oct 31 + 60 > Dec 16
    expect(oct.windows[0]!.mature).toBe(true);
    const dec = cs.find((c) => c.month === '2026-12')!;
    expect(dec.windows[0]!.rate).toBeNull(); // nobody observed for 30 days yet
  });
  it('opportunity is size × AOV × assumed response, or nothing', () => {
    expect(opportunity(100, 400000, 5)).toBe(2000000);
    expect(opportunity(0, 400000, 5)).toBeNull();
    expect(opportunity(10, null, 5)).toBeNull();
  });
});

const fact = (over: Partial<CustomerFacts> = {}): CustomerFacts => ({
  id: 'x', code: 'CU-1', name: 'A', status: 'active', lifecycle: 'returning', rfmSegment: 'Loyal', r: 4, f: 3, m: 3, validOrders: 3, revenueMinor: 1200000, daysSinceLastOrder: 20,
  daysSinceFirstOrder: 200, daysSinceDelivery: 15, replenishmentDueInDays: 5, avgIntervalDays: 40, riskScore: 0, skus: ['FG-SHJ-030'], tags: ['resin-journey'], country: 'PK', city: 'Lahore',
  acquisitionSource: 'shopify', isWholesale: false, isVip: false, consent: { email: 'granted', whatsapp: 'unknown', sms: 'unknown' }, suppressed: { email: false, whatsapp: false, sms: false },
  openTickets: 0, openComplaints: 0, ...over });

describe('segments', () => {
  it('evaluates nested AND/OR groups and money in major units', () => {
    const g = GroupSchema.parse({ match: 'all', rules: [{ field: 'bought_sku', op: 'includes', value: 'fg-shj-030' },
      { match: 'any', rules: [{ field: 'revenue', op: 'gte', value: 10000 }, { field: 'city', op: 'eq', value: 'karachi' }] }] });
    expect(evalGroup(fact(), g)).toBe(true);
    expect(evalGroup(fact({ revenueMinor: 500000 }), g)).toBe(false);
    expect(evalGroup(fact({ revenueMinor: 500000, city: 'Karachi' }), g)).toBe(true);
  });
  it('unknown values never match a comparison', () => {
    const g = GroupSchema.parse({ match: 'all', rules: [{ field: 'days_since_last_order', op: 'lt', value: 1000 }] });
    expect(evalGroup(fact({ daysSinceLastOrder: null }), g)).toBe(false);
  });
  it('supports "is one of" lists', () => {
    const g = GroupSchema.parse({ match: 'all', rules: [{ field: 'lifecycle', op: 'in', value: 'at_risk, inactive' }] });
    expect(evalGroup(fact({ lifecycle: 'inactive' }), g)).toBe(true);
    expect(evalGroup(fact(), g)).toBe(false);
  });
  it('marketing segments drop customers without consent, opted out, suppressed or erased', () => {
    const all = [fact({ id: '1' }), fact({ id: '2', consent: { email: 'withdrawn', whatsapp: 'unknown', sms: 'unknown' } }), fact({ id: '3', suppressed: { email: true, whatsapp: false, sms: false } }),
      fact({ id: '4', consent: { email: 'unknown', whatsapp: 'unknown', sms: 'unknown' } }), fact({ id: '5', status: 'redacted' })];
    const g = GroupSchema.parse({ match: 'all', rules: [{ field: 'valid_orders', op: 'gte', value: 1 }] });
    const m = members(all, g, 'email');
    expect(m.included.map((c) => c.id)).toEqual(['1']);
    expect(m.excludedNoConsent).toBe(3);
    expect(marketingEligible(fact(), 'whatsapp')).toBe(false);
  });
  it('rejects unknown fields', () => {
    expect(GroupSchema.safeParse({ match: 'all', rules: [{ field: 'health_condition', op: 'eq', value: 'x' }] }).success).toBe(false);
  });
});

describe('identity resolution', () => {
  it('matches Shopify id first, then email, then phone; reports keys owned by someone else', () => {
    expect(resolve({ shopify_customer_id: '1', email_hash: 'e' }, { shopify_customer_id: 'A', email_hash: 'B' })).toMatchObject({ customerId: 'A', matchedBy: 'shopify_customer_id', conflicts: [{ kind: 'email_hash', owner: 'B' }] });
    expect(resolve({ email_hash: 'e', phone_hash: 'p' }, { phone_hash: 'C' })).toMatchObject({ customerId: 'C', matchedBy: 'phone_hash' });
    expect(resolve({ email_hash: 'e' }, {})).toMatchObject({ customerId: null, matchedBy: null });
  });
  it('does not join two people on a shared phone when their Shopify ids or emails differ', () => {
    const held = () => ({ shopify_customer_id: ['555'], email_hash: ['ayesha'] });
    expect(resolve({ shopify_customer_id: '888', phone_hash: 'p' }, { phone_hash: 'A' }, held)).toMatchObject({ customerId: null, conflicts: [{ kind: 'phone_hash', owner: 'A' }] });
    expect(resolve({ email_hash: 'bilal', phone_hash: 'p' }, { phone_hash: 'A' }, held).customerId).toBeNull();
    // Guest checkout with only the phone: same person
    expect(resolve({ phone_hash: 'p' }, { phone_hash: 'A' }, held).customerId).toBe('A');
  });
});

describe('support triage', () => {
  it('escalates health and contamination wording in English, Roman Urdu and Urdu', () => {
    expect(triage('general', 'I got a rash after using it').escalate).toBe(true);
    expect(triage('general', 'mujhe ulti aa rahi hai').escalate).toBe(true);
    expect(triage('general', 'استعمال کے بعد الرجی ہو گئی').escalate).toBe(true);
    expect(triage('product_quality', 'there was a piece of glass in the jar').priority).toBe('urgent');
    expect(triage('safety_concern', 'question').escalate).toBe(true);
  });
  it('does not escalate ordinary words that merely contain a term', () => {
    expect(triage('general', 'Can I order multiple jars? I want to switch flavours.').escalate).toBe(false);
  });
  it('raises damage and missing parcels to high', () => {
    expect(triage('damaged_product', 'lid cracked').priority).toBe('high');
    expect(triage('general', 'hello', 'low').priority).toBe('low');
  });
  it('computes response, resolution, CSAT and overdue', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    const m = supportMetrics([
      { created_at: '2026-12-15T00:00:00Z', first_response_at: '2026-12-15T02:00:00Z', resolved_at: '2026-12-15T10:00:00Z', csat: 5, reopened_count: 0, status: 'resolved', due_at: null, priority: 'normal' },
      { created_at: '2026-12-10T00:00:00Z', first_response_at: null, resolved_at: null, csat: null, reopened_count: 1, status: 'open', due_at: '2026-12-13T00:00:00Z', priority: 'normal' },
    ], now);
    expect(m).toMatchObject({ open: 1, overdue: 1, avgFirstResponseH: 2, avgResolutionH: 10, csatAvg: 5, reopened: 1, awaitingFirstResponse: 1, firstResponseBreaches: 1 });
  });
});

/**
 * Dynamic customer segments: a definition (nested AND/OR groups of rules) evaluated against each customer's facts.
 * Pure code; loading the facts is in queries.ts. Segments never use or infer health conditions: the only product
 * field is "bought SKU", which is a purchase fact. See docs/engage/CUSTOMER_SEGMENTATION.md.
 */
import { z } from 'zod';
import type { Lifecycle } from './metrics';
import type { Rules } from './rules';

export type ConsentState = 'granted' | 'denied' | 'withdrawn' | 'unknown';
export interface CustomerFacts {
  id: string; code: string; name: string; status: 'active' | 'merged' | 'redacted';
  lifecycle: Lifecycle; rfmSegment: string | null; r: number | null; f: number | null; m: number | null;
  validOrders: number; revenueMinor: number; daysSinceLastOrder: number | null; daysSinceFirstOrder: number | null;
  daysSinceDelivery: number | null; replenishmentDueInDays: number | null; avgIntervalDays: number | null; riskScore: number | null;
  skus: string[]; tags: string[]; country: string | null; city: string | null; acquisitionSource: string; isWholesale: boolean; isVip: boolean;
  consent: Record<'email' | 'whatsapp' | 'sms', ConsentState>; suppressed: Record<'email' | 'whatsapp' | 'sms', boolean>;
  openTickets: number; openComplaints: number;
}

export const FIELDS = {
  lifecycle: { label: 'Lifecycle stage', type: 'enum', options: ['prospect', 'new', 'returning', 'vip', 'at_risk', 'inactive'] },
  rfm_segment: { label: 'RFM segment', type: 'enum', options: ['Champions', 'Loyal', 'Potential loyalists', 'New', 'Promising', 'Needs attention', 'At risk', 'Cannot lose', 'Hibernating', 'Lost'] },
  valid_orders: { label: 'Orders (not cancelled)', type: 'number' },
  revenue: { label: 'Lifetime revenue (major units)', type: 'money' },
  days_since_last_order: { label: 'Days since last order', type: 'number' },
  days_since_first_order: { label: 'Days since first order', type: 'number' },
  days_since_delivery: { label: 'Days since last delivery', type: 'number' },
  replenishment_due_in_days: { label: 'Replenishment due in (days, negative = overdue)', type: 'number' },
  avg_interval_days: { label: 'Average days between orders', type: 'number' },
  r_score: { label: 'Recency score (1–5)', type: 'number' },
  f_score: { label: 'Frequency score (1–5)', type: 'number' },
  m_score: { label: 'Monetary score (1–5)', type: 'number' },
  risk_score: { label: 'Churn risk score (0–100)', type: 'number' },
  bought_sku: { label: 'Bought product (SKU)', type: 'list' },
  tag: { label: 'Customer tag', type: 'list' },
  country: { label: 'Country (ISO code)', type: 'text' },
  city: { label: 'City', type: 'text' },
  acquisition_source: { label: 'Acquired from', type: 'enum', options: ['shopify', 'offline', 'whatsapp', 'instagram', 'wholesale', 'marketplace', 'manual', 'demo'] },
  is_wholesale: { label: 'Wholesale customer', type: 'bool' },
  is_vip: { label: 'VIP (meets VIP rule)', type: 'bool' },
  email_consent: { label: 'Email marketing consent', type: 'enum', options: ['granted', 'denied', 'withdrawn', 'unknown'] },
  whatsapp_consent: { label: 'WhatsApp marketing consent', type: 'enum', options: ['granted', 'denied', 'withdrawn', 'unknown'] },
  open_tickets: { label: 'Open support tickets', type: 'number' },
  open_complaints: { label: 'Open complaints (quality, damage, safety)', type: 'number' },
} as const;
export type Field = keyof typeof FIELDS;
export const OPS = { eq: 'is', neq: 'is not', gt: '>', gte: '≥', lt: '<', lte: '≤', in: 'is one of', includes: 'includes', excludes: 'does not include', is_true: 'is yes', is_false: 'is no' } as const;
export type Op = keyof typeof OPS;

const RuleSchema = z.object({ field: z.enum(Object.keys(FIELDS) as [Field, ...Field[]]), op: z.enum(Object.keys(OPS) as [Op, ...Op[]]), value: z.union([z.string().max(200), z.number(), z.boolean()]).optional() });
export type Rule = z.infer<typeof RuleSchema>;
export interface Group { match: 'all' | 'any'; rules: (Rule | Group)[] }
export const GroupSchema: z.ZodType<Group> = z.lazy(() => z.object({ match: z.enum(['all', 'any']), rules: z.array(z.union([RuleSchema, GroupSchema])).min(1).max(20) }));

const isGroup = (x: Rule | Group): x is Group => 'match' in x;

function valueOf(c: CustomerFacts, f: Field): unknown {
  switch (f) {
    case 'lifecycle': return c.lifecycle;
    case 'rfm_segment': return c.rfmSegment;
    case 'valid_orders': return c.validOrders;
    case 'revenue': return c.revenueMinor;
    case 'days_since_last_order': return c.daysSinceLastOrder;
    case 'days_since_first_order': return c.daysSinceFirstOrder;
    case 'days_since_delivery': return c.daysSinceDelivery;
    case 'replenishment_due_in_days': return c.replenishmentDueInDays;
    case 'avg_interval_days': return c.avgIntervalDays;
    case 'r_score': return c.r;
    case 'f_score': return c.f;
    case 'm_score': return c.m;
    case 'risk_score': return c.riskScore;
    case 'bought_sku': return c.skus.map((s) => s.toUpperCase());
    case 'tag': return c.tags.map((s) => s.toLowerCase());
    case 'country': return c.country?.toUpperCase() ?? null;
    case 'city': return c.city?.toLowerCase() ?? null;
    case 'acquisition_source': return c.acquisitionSource;
    case 'is_wholesale': return c.isWholesale;
    case 'is_vip': return c.isVip;
    case 'email_consent': return c.consent.email;
    case 'whatsapp_consent': return c.consent.whatsapp;
    case 'open_tickets': return c.openTickets;
    case 'open_complaints': return c.openComplaints;
  }
}

/** Money rules are written in major units (Rs 10,000 → 10000) and compared in minor units. */
function normalise(field: Field, v: Rule['value']): unknown {
  const t = FIELDS[field].type;
  if (t === 'money') return Math.round(Number(v) * 100);
  if (t === 'number') return Number(v);
  if (field === 'bought_sku' || field === 'country') return String(v ?? '').toUpperCase().trim();
  if (field === 'tag' || field === 'city') return String(v ?? '').toLowerCase().trim();
  return typeof v === 'string' ? v.trim() : v;
}

export function evalRule(c: CustomerFacts, r: Rule): boolean {
  const actual = valueOf(c, r.field);
  const v = normalise(r.field, r.value);
  switch (r.op) {
    case 'is_true': return actual === true;
    case 'is_false': return actual === false;
    case 'includes': return Array.isArray(actual) && actual.includes(v);
    case 'excludes': return Array.isArray(actual) && !actual.includes(v);
    case 'in': return String(r.value ?? '').split(',').map((x) => normalise(r.field, x.trim())).includes(actual);
    case 'eq': return actual === v;
    case 'neq': return actual !== v;
  }
  if (actual === null || actual === undefined || typeof actual !== 'number' || Number.isNaN(v)) return false; // unknown values never match a comparison
  const n = v as number;
  return r.op === 'gt' ? actual > n : r.op === 'gte' ? actual >= n : r.op === 'lt' ? actual < n : actual <= n;
}

export function evalGroup(c: CustomerFacts, g: Group): boolean {
  return g.match === 'all' ? g.rules.every((x) => (isGroup(x) ? evalGroup(c, x) : evalRule(c, x))) : g.rules.some((x) => (isGroup(x) ? evalGroup(c, x) : evalRule(c, x)));
}

/** May this customer receive promotional messages on this channel? Consent granted, not suppressed, active record. */
export const marketingEligible = (c: CustomerFacts, ch: 'email' | 'whatsapp' | 'sms') => c.status === 'active' && c.consent[ch] === 'granted' && !c.suppressed[ch];

export function members(all: CustomerFacts[], def: Group, marketingChannel: 'email' | 'whatsapp' | 'sms' | null): { included: CustomerFacts[]; excludedNoConsent: number } {
  const matched = all.filter((c) => c.status === 'active' && evalGroup(c, def));
  if (!marketingChannel) return { included: matched, excludedNoConsent: 0 };
  const included = matched.filter((c) => marketingEligible(c, marketingChannel));
  return { included, excludedNoConsent: matched.length - included.length };
}

/** Built-in segments (created for every brand, editable thresholds come from the rules). */
export function systemSegments(rules: Rules): { key: string; name: string; description: string; definition: Group; marketing_channel: 'email' | 'whatsapp' | null }[] {
  const r = (field: Field, op: Op, value?: string | number | boolean): Rule => ({ field, op, value });
  const all = (...rules: (Rule | Group)[]): Group => ({ match: 'all', rules });
  return [
    { key: 'first_time', name: 'First-time customers', description: 'Exactly one order that was not cancelled.', definition: all(r('valid_orders', 'eq', 1)), marketing_channel: null },
    { key: 'returning', name: 'Returning customers', description: 'Two or more orders.', definition: all(r('valid_orders', 'gte', 2)), marketing_channel: null },
    { key: 'high_value', name: 'High-value customers', description: `Lifetime revenue of at least ${rules.highValueMinRevenueMinor / 100} (brand currency).`, definition: all(r('revenue', 'gte', rules.highValueMinRevenueMinor / 100)), marketing_channel: null },
    { key: 'frequent', name: 'Frequent buyers', description: 'Frequency score 4 or 5.', definition: all(r('f_score', 'gte', 4)), marketing_channel: null },
    { key: 'vip', name: 'VIP customers', description: `At least ${rules.vipMinOrders} orders or ${rules.vipMinRevenueMinor / 100} lifetime revenue.`, definition: all(r('is_vip', 'is_true')), marketing_channel: null },
    { key: 'recently_delivered', name: 'Recently delivered', description: `A parcel delivered in the last ${rules.recentlyDeliveredDays} days.`, definition: all(r('days_since_delivery', 'lte', rules.recentlyDeliveredDays)), marketing_channel: null },
    { key: 'replenishment_due', name: 'Approaching replenishment', description: `Expected next order (from observed intervals) within ${rules.replenishWindowDays} days or up to 30 days overdue.`, definition: all(r('replenishment_due_in_days', 'lte', rules.replenishWindowDays), r('replenishment_due_in_days', 'gte', -30)), marketing_channel: null },
    { key: 'inactive', name: 'Inactive customers', description: `No order for more than ${rules.inactiveDays} days.`, definition: all(r('lifecycle', 'eq', 'inactive')), marketing_channel: null },
    { key: 'winback', name: 'Eligible for win-back (email)', description: `Last order ${rules.winbackMinDays}–${rules.winbackMaxDays} days ago, no open complaint, and email marketing consent.`, definition: all(r('days_since_last_order', 'gte', rules.winbackMinDays), r('days_since_last_order', 'lte', rules.winbackMaxDays), r('open_complaints', 'eq', 0)), marketing_channel: 'email' },
    { key: 'wholesale', name: 'Wholesale customers', description: 'Marked as wholesale.', definition: all(r('is_wholesale', 'is_true')), marketing_channel: null },
    { key: 'unresolved_support', name: 'Unresolved support issues', description: 'At least one open ticket.', definition: all(r('open_tickets', 'gte', 1)), marketing_channel: null },
    { key: 'email_consent', name: 'Email marketing consent', description: 'Granted email marketing consent and not suppressed.', definition: all(r('valid_orders', 'gte', 0)), marketing_channel: 'email' },
    { key: 'whatsapp_consent', name: 'WhatsApp marketing consent', description: 'Granted WhatsApp marketing consent and not suppressed.', definition: all(r('valid_orders', 'gte', 0)), marketing_channel: 'whatsapp' },
  ];
}

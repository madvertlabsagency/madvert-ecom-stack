/**
 * Support desk rules (pure). Escalation is deterministic and deliberately over-inclusive: a possible adverse reaction,
 * contamination or serious health complaint always goes to a person, in English, Roman Urdu or Urdu.
 * See docs/engage/CUSTOMER_SUPPORT_AI.md.
 */
export const CATEGORIES = {
  order_status: 'Order status', delivery_delay: 'Delivery delay', payment_issue: 'Payment issue', missing_parcel: 'Missing parcel',
  damaged_product: 'Damaged product', packaging_issue: 'Packaging issue', product_quality: 'Product quality complaint', product_usage: 'Product usage inquiry',
  refund_request: 'Refund request', return_request: 'Return request', subscription: 'Subscription inquiry', general: 'General inquiry', safety_concern: 'Safety concern',
} as const;
export type Category = keyof typeof CATEGORIES;
export type Priority = 'low' | 'normal' | 'high' | 'urgent';
export const COMPLAINT_CATEGORIES: Category[] = ['damaged_product', 'packaging_issue', 'product_quality', 'safety_concern', 'missing_parcel'];

// Lower-case substrings. Roman Urdu and Urdu terms for vomiting, itching, swelling, hospital, allergy, breathing.
const SAFETY_TERMS = [
  'allerg', 'reaction', 'rash', 'hives', 'itch', 'swell', 'vomit', 'nausea', 'diarrh', 'dizz', 'faint', 'hospital', 'doctor', 'emergency',
  'breath', 'chest pain', 'palpitation', 'side effect', 'side-effect', 'poison', 'contaminat', 'mould', 'mold', 'fungus', 'insect', 'worm',
  'glass', 'metal piece', 'foreign object', 'expired', 'pregnan', 'child swallowed', 'overdose', 'bleed',
  'ulti', 'kharish', 'sujan', 'saans', 'chakkar', 'daane', 'allergy', 'hospital le', 'tabiyat kharab', 'tabiat kharab',
  'الرجی', 'الٹی', 'خارش', 'سوجن', 'ہسپتال', 'سانس', 'چکر', 'زہر',
];
const ANGRY_TERMS = ['fraud', 'scam', 'consumer court', 'legal action', 'lawyer', 'police', 'dhoka', 'dhokha', 'دھوکہ'];

/** Latin terms match at a word start ("ulti" matches "ultiyan", not "multiple"); Urdu script matches anywhere. */
const hit = (text: string, term: string) => (/^[\x20-\x7e]+$/.test(term) ? new RegExp(`(^|[^a-z])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(text) : text.includes(term));

export interface Triage { category: Category; priority: Priority; escalate: boolean; reasons: string[] }

/** Category chosen by staff plus the message text -> priority and whether a person must take over now. */
export function triage(category: Category, text: string, requested: Priority = 'normal'): Triage {
  const t = ` ${text.toLowerCase()} `;
  const reasons: string[] = [];
  const safety = SAFETY_TERMS.filter((w) => hit(t, w));
  if (category === 'safety_concern') reasons.push('Category is a safety concern');
  if (safety.length) reasons.push(`Possible health or contamination issue mentioned (${safety.slice(0, 3).join(', ')})`);
  const angry = ANGRY_TERMS.filter((w) => hit(t, w));
  if (angry.length) reasons.push(`Legal or fraud language (${angry.slice(0, 2).join(', ')})`);
  const escalate = reasons.length > 0;
  let priority: Priority = requested;
  if (escalate) priority = 'urgent';
  else if ((['damaged_product', 'product_quality', 'missing_parcel', 'payment_issue'] as Category[]).includes(category) && (priority === 'low' || priority === 'normal')) priority = 'high';
  return { category, priority, escalate, reasons };
}

/** Hours until a first response is due and until resolution is due. */
export const SLA: Record<Priority, { firstResponseH: number; resolutionH: number }> = {
  urgent: { firstResponseH: 2, resolutionH: 24 }, high: { firstResponseH: 8, resolutionH: 48 }, normal: { firstResponseH: 24, resolutionH: 72 }, low: { firstResponseH: 48, resolutionH: 120 },
};
export const dueAt = (createdAt: Date, p: Priority) => new Date(createdAt.getTime() + SLA[p].resolutionH * 3_600_000);

export interface TicketTimes { created_at: Date | string; first_response_at: Date | string | null; resolved_at: Date | string | null; csat: number | null; reopened_count: number; status: string; due_at: Date | string | null; priority: Priority }
/** Support metrics. Averages only over tickets that have the timestamp; overdue = open past its resolution deadline. */
export function supportMetrics(ts: TicketTimes[], now: Date) {
  const ms = (a: Date | string, b: Date | string) => new Date(b).getTime() - new Date(a).getTime();
  const fr = ts.filter((t) => t.first_response_at).map((t) => ms(t.created_at, t.first_response_at!));
  const rs = ts.filter((t) => t.resolved_at).map((t) => ms(t.created_at, t.resolved_at!));
  const cs = ts.filter((t) => t.csat !== null).map((t) => t.csat!);
  const open = ts.filter((t) => !['resolved', 'closed'].includes(t.status));
  const avgH = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length / 3_600_000) * 10) / 10 : null);
  return {
    total: ts.length, open: open.length, escalated: ts.filter((t) => t.status === 'escalated').length,
    overdue: open.filter((t) => t.due_at && new Date(t.due_at) < now).length,
    awaitingFirstResponse: open.filter((t) => !t.first_response_at).length,
    firstResponseBreaches: ts.filter((t) => { const lim = SLA[t.priority].firstResponseH * 3_600_000; return t.first_response_at ? ms(t.created_at, t.first_response_at) > lim : ms(t.created_at, now) > lim; }).length,
    avgFirstResponseH: avgH(fr), avgResolutionH: avgH(rs),
    csatAvg: cs.length ? Math.round((cs.reduce((a, b) => a + b, 0) / cs.length) * 10) / 10 : null, csatResponses: cs.length,
    satisfiedShare: cs.length ? cs.filter((c) => c >= 4).length / cs.length : null,
    reopened: ts.filter((t) => t.reopened_count > 0).length,
  };
}

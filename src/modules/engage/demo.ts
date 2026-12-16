/**
 * Madvert Engage demo workspace for Earthly Elementals. EVERYTHING here is fictional: customers, names, orders,
 * consent records, tickets and notes. Contact details are non-contactable by construction (emails end in the
 * reserved `.invalid` domain, phone numbers are +92 000 ... which no network routes). Rows live only in a brand
 * flagged is_demo (engage.demo_orders refuses any other brand), are never synchronised to Shopify, WhatsApp or an
 * email provider, and messaging stays disabled. Reset rebuilds the same data.
 *
 * Journeys built in (see docs/engage/PROJECT_STATUS.md for the walkthrough):
 *  - Shilajit Resin regulars reorder roughly every 6–7 weeks; several are VIP / Champions, two have lapsed (win-back).
 *  - Shilajit Gummies regulars reorder roughly monthly and some cross-buy resin.
 *  - Moringa buyers: a newer product with a higher return-to-origin share and shorter, irregular intervals.
 *  - One-time buyers from earlier campaigns who never returned, and recent first-time buyers.
 *  - Wholesale accounts, offline/Instagram/WhatsApp leads with no order yet, and a WhatsApp + Shopify duplicate pair.
 */
import type { Tx } from '@/core/db';
import type { Ctx } from './access';
import { addDays } from './metrics';
import { refreshStats } from './stats';
import { attachKeys, keysFor, maskedFor, nextCustomerCode } from './sync';
import { initializeEngage } from './operations';
import { dueAt, triage, type Category, type Priority } from './support';

export const DEMO_NOTICE = 'Demo workspace: every customer, order, message and ticket here is fictional sample data. Nothing is sent to customers or synchronised to Shopify, WhatsApp or email providers.';

function rng(seed: number) { let x = seed; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; }

export const DEMO_PRODUCTS: Record<string, { title: string; price: number; rto: number }> = {
  'FG-SHJ-030': { title: 'Shilajit Resin (illustrative 30 g jar)', price: 399900, rto: 0.1 },
  'FG-GUM-001': { title: 'Shilajit Gummies (illustrative bottle)', price: 299900, rto: 0.1 },
  'FG-MOR-100': { title: 'Moringa Powder (illustrative 100 g pouch)', price: 129900, rto: 0.25 },
  'BN-SHJ-GUM': { title: 'Shilajit Resin and Gummies Bundle', price: 489900, rto: 0.15 },
};
const FIRST = ['Ayesha', 'Bilal', 'Hamza', 'Fatima', 'Usman', 'Zainab', 'Ali', 'Maryam', 'Hassan', 'Sana', 'Omar', 'Hira', 'Saad', 'Mahnoor', 'Ahmed', 'Iqra', 'Danish', 'Noor', 'Faisal', 'Amna',
  'Kashif', 'Rabia', 'Imran', 'Saba', 'Zeeshan', 'Mehwish', 'Tariq', 'Areeba', 'Shahzad', 'Komal', 'Asad', 'Laiba', 'Waqas', 'Nimra', 'Junaid', 'Kiran', 'Adeel', 'Aiman', 'Farhan', 'Sidra'];
const LAST = ['Khan', 'Ahmed', 'Malik', 'Qureshi', 'Butt', 'Sheikh', 'Chaudhry', 'Raza', 'Siddiqui', 'Mirza', 'Hussain', 'Javed', 'Iqbal', 'Aslam', 'Abbasi', 'Rana', 'Baig', 'Shah'];
const CITIES: [string, string, string][] = [['Lahore', 'Punjab', 'PK'], ['Karachi', 'Sindh', 'PK'], ['Islamabad', 'Islamabad', 'PK'], ['Rawalpindi', 'Punjab', 'PK'], ['Faisalabad', 'Punjab', 'PK'],
  ['Multan', 'Punjab', 'PK'], ['Peshawar', 'Khyber Pakhtunkhwa', 'PK'], ['Sialkot', 'Punjab', 'PK'], ['Hyderabad', 'Sindh', 'PK'], ['Quetta', 'Balochistan', 'PK'], ['Lahore', 'Punjab', 'PK'], ['Karachi', 'Sindh', 'PK'], ['Dubai', 'Dubai', 'AE']];

type Arche = 'resin_loyal' | 'gummy_regular' | 'moringa_regular' | 'lapsed' | 'one_time_old' | 'new' | 'second_recent' | 'wholesale' | 'prospect' | 'rto_prone';
const MIX: [Arche, number][] = [['resin_loyal', 14], ['gummy_regular', 16], ['moringa_regular', 10], ['lapsed', 18], ['one_time_old', 45], ['new', 30], ['second_recent', 15], ['wholesale', 4], ['prospect', 4], ['rto_prone', 4]];

interface Plan { days: number[]; sku: string; qty: number; cross?: string }
function planFor(a: Arche, r: () => number): Plan {
  const span = (from: number, to: number) => Math.round(from + r() * (to - from));
  const series = (start: number, interval: number, jitter: number, until: number) => { const d: number[] = []; for (let x = start; x <= until; x += interval + span(-jitter, jitter)) d.push(x); return d; };
  switch (a) {
    case 'resin_loyal': return { days: series(-span(260, 520), 44, 6, -span(2, 30)), sku: 'FG-SHJ-030', qty: 1, cross: r() < 0.4 ? 'FG-GUM-001' : undefined };
    case 'gummy_regular': return { days: series(-span(120, 330), 32, 5, -span(1, 25)), sku: 'FG-GUM-001', qty: 1, cross: r() < 0.3 ? 'FG-SHJ-030' : undefined };
    case 'moringa_regular': return { days: series(-span(90, 200), 30, 10, -span(3, 30)), sku: 'FG-MOR-100', qty: span(1, 2) };
    case 'lapsed': { const end = -span(130, 420); return { days: series(end - span(60, 150), 45, 8, end), sku: r() < 0.6 ? 'FG-SHJ-030' : 'FG-GUM-001', qty: 1 }; }
    case 'one_time_old': return { days: [-span(65, 520)], sku: pick(r, ['FG-SHJ-030', 'FG-SHJ-030', 'FG-GUM-001', 'FG-MOR-100', 'BN-SHJ-GUM']), qty: 1 };
    case 'new': return { days: [-span(0, 50)], sku: pick(r, ['FG-SHJ-030', 'FG-GUM-001', 'FG-GUM-001', 'FG-MOR-100', 'BN-SHJ-GUM']), qty: 1 };
    case 'second_recent': { const b = -span(2, 35); return { days: [b - span(28, 70), b], sku: pick(r, ['FG-SHJ-030', 'FG-GUM-001', 'FG-MOR-100']), qty: 1 }; }
    case 'wholesale': return { days: series(-span(300, 450), 60, 10, -span(5, 40)), sku: pick(r, ['FG-SHJ-030', 'FG-GUM-001']), qty: span(10, 24) };
    case 'prospect': return { days: [], sku: 'FG-SHJ-030', qty: 1 };
    case 'rto_prone': return { days: [-span(100, 200), -span(20, 90)], sku: pick(r, ['FG-MOR-100', 'BN-SHJ-GUM']), qty: 1 };
  }
}
function pick<T>(r: () => number, xs: T[]): T { return xs[Math.floor(r() * xs.length)]!; }

const TICKETS: { cat: Category; subject: string; msg: string; prio?: Priority; state: 'open' | 'pending_customer' | 'resolved' | 'escalated'; csat?: number; approval?: 'refund' | 'replacement'; arche?: Arche }[] = [
  { cat: 'order_status', subject: 'Where is my order?', msg: 'Assalam o alaikum, I ordered 3 days ago. Kab tak deliver hoga?', state: 'resolved', csat: 5 },
  { cat: 'order_status', subject: 'Order confirmation', msg: 'Did my order go through? I did not get a confirmation SMS.', state: 'resolved', csat: 4 },
  { cat: 'delivery_delay', subject: 'Parcel late', msg: 'It has been 6 days and the parcel has not arrived in Quetta.', state: 'resolved', csat: 3 },
  { cat: 'delivery_delay', subject: 'Courier did not come', msg: 'Rider ne call nahi kiya, status says attempted.', state: 'open', prio: 'high' },
  { cat: 'delivery_delay', subject: 'Delivery taking long', msg: 'Please check my order, still in transit.', state: 'pending_customer' },
  { cat: 'missing_parcel', subject: 'Marked delivered but not received', msg: 'Tracking says delivered but nobody at home received it.', state: 'open' },
  { cat: 'damaged_product', subject: 'Jar lid broken', msg: 'The jar lid was cracked when it arrived. Photos attached.', state: 'open', approval: 'replacement' },
  { cat: 'damaged_product', subject: 'Gummies bottle leaked', msg: 'Bottle seal was open on arrival.', state: 'resolved', csat: 4, approval: 'replacement' },
  { cat: 'packaging_issue', subject: 'Box crushed', msg: 'Outer box crushed, product fine.', state: 'resolved', csat: 4 },
  { cat: 'product_quality', subject: 'Texture different from last time', msg: 'The resin feels harder than my previous jar. Is this normal?', state: 'resolved', csat: 4, arche: 'resin_loyal' },
  { cat: 'product_quality', subject: 'Taste changed', msg: 'Gummies taste different this batch.', state: 'open', arche: 'gummy_regular' },
  { cat: 'product_usage', subject: 'How to use resin', msg: 'How much should I take and with what?', state: 'resolved', csat: 5 },
  { cat: 'product_usage', subject: 'Moringa recipes', msg: 'Can I add Moringa to tea?', state: 'resolved', csat: 5 },
  { cat: 'product_usage', subject: 'Gummies timing', msg: 'Subah lena hai ya raat ko?', state: 'resolved', csat: 4 },
  { cat: 'refund_request', subject: 'Want refund', msg: 'I ordered by mistake, please refund.', state: 'open', approval: 'refund' },
  { cat: 'refund_request', subject: 'Refund for late delivery', msg: 'Order came after 10 days, I want money back.', state: 'resolved', csat: 2 },
  { cat: 'return_request', subject: 'Return unopened jar', msg: 'Can I return an unopened jar?', state: 'pending_customer' },
  { cat: 'payment_issue', subject: 'Paid twice', msg: 'I think I was charged twice on card.', state: 'resolved', csat: 4 },
  { cat: 'general', subject: 'Wholesale pricing', msg: 'We run a store in Sialkot and want bulk pricing.', state: 'resolved', csat: 5, arche: 'wholesale' },
  { cat: 'general', subject: 'Do you ship to UAE?', msg: 'Do you deliver to Dubai?', state: 'resolved', csat: 5 },
  { cat: 'general', subject: 'Gift wrapping', msg: 'Can you gift wrap my order?', state: 'resolved', csat: 4 },
  { cat: 'subscription', subject: 'Monthly delivery', msg: 'Can I get gummies every month automatically?', state: 'resolved', csat: 4, arche: 'gummy_regular' },
  { cat: 'safety_concern', subject: 'Felt unwell after use', msg: 'After taking it I felt dizzy and had a rash on my arm. What should I do?', state: 'escalated' },
  { cat: 'general', subject: 'Product question', msg: 'Meri ammi ko ulti aur chakkar aa rahe hain, kya ye lena theek hai?', state: 'escalated' },
  { cat: 'order_status', subject: 'Change address', msg: 'Please change the delivery address before dispatch.', state: 'resolved', csat: 5 },
  { cat: 'delivery_delay', subject: 'COD rider asked extra money', msg: 'Rider asked for extra delivery charges.', state: 'resolved', csat: 3 },
  { cat: 'order_status', subject: 'Cancel order', msg: 'Please cancel my order, I ordered twice.', state: 'resolved', csat: 5 },
  { cat: 'product_usage', subject: 'Storage', msg: 'Should I keep the resin in the fridge?', state: 'open' },
  { cat: 'general', subject: 'Authenticity', msg: 'How do I know this is original?', state: 'resolved', csat: 5 },
  { cat: 'delivery_delay', subject: 'Late again', msg: 'Second time delivery is late. Very disappointed.', state: 'open', prio: 'high', arche: 'lapsed' },
  { cat: 'product_quality', subject: 'Bundle missing gummies', msg: 'Bundle arrived without the gummies bottle.', state: 'open', prio: 'high' },
  { cat: 'general', subject: 'Discount code not working', msg: 'WELCOME10 is not applying at checkout.', state: 'resolved', csat: 4 },
];

export async function seedEngageDemo(tx: Tx, ctx: Ctx) {
  const B = ctx.brandId;
  const [brand] = await tx`select is_demo from core.brands where id = ${B}`;
  if (!brand?.is_demo) throw new Error('Demo data can only be created in a demo brand');
  await initializeEngage(tx, B, { isDemo: true, currency: 'PKR' });
  await tx`update engage.settings set is_demo = true, messaging_enabled = false where brand_id = ${B}`;
  const r = rng(20261216);
  const today = ctx.today;
  const ids: { id: string; arche: Arche; code: string; orders: string[] }[] = [];
  let n = 0, orderNo = 5001;
  for (const [arche, count] of MIX) for (let k = 0; k < count; k++) {
    n++;
    const first = pick(r, FIRST), last = pick(r, LAST), [city, province, country] = pick(r, CITIES);
    const email = `cu${String(n).padStart(3, '0')}@demo.invalid`, phone = `+920000000${String(n).padStart(3, '0')}`;
    const source = arche === 'prospect' ? pick(r, ['instagram', 'whatsapp', 'offline'] as const) : arche === 'wholesale' ? 'wholesale' : r() < 0.06 ? 'whatsapp' : 'shopify';
    const code = await nextCustomerCode(tx, B);
    const m = maskedFor(email, phone);
    const lang = r() < 0.55 ? 'en' : r() < 0.75 ? 'roman_ur' : 'ur';
    const tags = [arche === 'wholesale' ? 'wholesale' : null, arche === 'resin_loyal' ? 'resin-journey' : arche === 'gummy_regular' ? 'gummies-journey' : arche === 'moringa_regular' ? 'moringa-journey' : null].filter(Boolean) as string[];
    const [c] = await tx`insert into engage.customers (brand_id, code, display_name, first_name, preferred_language, acquisition_source, is_wholesale, tags, city, province, country, email_masked, phone_last4, is_demo)
      values (${B}, ${code}, ${arche === 'wholesale' ? `${last} Traders (demo)` : `${first} ${last}`}, ${first}, ${lang}, ${source}, ${arche === 'wholesale'}, ${tags}, ${city}, ${province}, ${country}, ${m.email_masked}, ${m.phone_last4}, true) returning id`;
    await tx`insert into engage.customer_contacts (customer_id, brand_id, email, phone) values (${c!.id}, ${B}, ${email}, ${phone})`;
    await attachKeys(tx, B, c!.id, { ...keysFor(email, phone), shopify_customer_id: source === 'shopify' ? `DEMO-${7000 + n}` : null }, 'demo', 'demo seed');
    const plan = planFor(arche, r);
    const orders: string[] = [];
    plan.days.forEach((off, i) => {
      const day = addDays(today, off);
      const skus = [plan.sku, ...(plan.cross && i % 2 === 1 ? [plan.cross] : [])];
      orders.push(JSON.stringify({ day, skus, qty: plan.qty, first: i === 0, i }));
    });
    const placed: string[] = [];
    for (const raw of orders) {
      const o = JSON.parse(raw) as { day: string; skus: string[]; qty: number; first: boolean };
      const age = -Math.round((Date.parse(o.day) - Date.parse(today)) / 86400000);
      const rto = arche === 'rto_prone' ? 0.5 : Math.max(...o.skus.map((s) => DEMO_PRODUCTS[s]!.rto));
      const x = r();
      const status = age <= 5 ? 'in_transit' : x < 0.05 ? 'cancelled' : x < 0.05 + rto ? 'rto' : 'delivered';
      const delivered = status === 'delivered' ? addDays(o.day, 2 + Math.floor(r() * 4)) : null;
      const gross = o.skus.reduce((a, s) => a + DEMO_PRODUCTS[s]!.price * o.qty, 0);
      const code10 = o.first && arche !== 'wholesale' && r() < 0.3;
      const discount = arche === 'wholesale' ? Math.round(gross * 0.25) : code10 ? Math.round(gross * 0.1) : 0;
      const refund = status === 'delivered' && r() < 0.03 ? Math.round((gross - discount) / 2) : 0;
      const ref = `#EE${orderNo++}`;
      const [d] = await tx`insert into engage.demo_orders (brand_id, customer_id, order_ref, placed_at, status, delivered_at, is_cod, channel, total_minor, discount_minor, refund_minor, discount_code)
        values (${B}, ${c!.id}, ${ref}, ${`${o.day}T${String(9 + Math.floor(r() * 12)).padStart(2, '0')}:15:00+05:00`}, ${status}, ${delivered ? `${delivered}T14:00:00+05:00` : null}, ${r() < 0.85},
                ${source === 'whatsapp' ? 'whatsapp' : arche === 'wholesale' ? 'wholesale' : 'online_store'}, ${gross - discount}, ${discount}, ${refund}, ${arche === 'wholesale' ? 'WHOLESALE25' : code10 ? 'WELCOME10' : null}) returning id`;
      for (const s of o.skus) await tx`insert into engage.demo_order_lines (brand_id, demo_order_id, sku, title, qty, unit_price_minor) values (${B}, ${d!.id}, ${s}, ${DEMO_PRODUCTS[s]!.title}, ${o.qty}, ${DEMO_PRODUCTS[s]!.price})`;
      placed.push(d!.id);
    }
    // Consent (fictional): Shopify checkout box for most online buyers; WhatsApp opt-in for some.
    const at = `${addDays(today, plan.days[0] ?? -30)}T12:00:00+05:00`;
    const e = r();
    if (e < 0.55) await tx`insert into engage.consent_events (brand_id, customer_id, channel, status, source, evidence, recorded_at) values (${B}, ${c!.id}, 'email', 'granted', 'demo', 'Demo: checkout checkbox', ${at})`;
    else if (e < 0.8) await tx`insert into engage.consent_events (brand_id, customer_id, channel, status, source, evidence, recorded_at) values (${B}, ${c!.id}, 'email', 'denied', 'demo', 'Demo: checkbox left empty', ${at})`;
    if (r() < 0.35) await tx`insert into engage.consent_events (brand_id, customer_id, channel, status, source, evidence, recorded_at) values (${B}, ${c!.id}, 'whatsapp', 'granted', 'demo', 'Demo: replied YES to opt-in', ${at})`;
    ids.push({ id: c!.id, arche, code, orders: placed });
  }
  // Four customers withdrew email consent later (and are suppressed).
  for (const x of ids.filter((i) => i.arche === 'lapsed').slice(0, 4)) {
    await tx`insert into engage.consent_events (brand_id, customer_id, channel, status, source, evidence, recorded_at) values (${B}, ${x.id}, 'email', 'withdrawn', 'demo', 'Demo: clicked unsubscribe', ${`${addDays(today, -20)}T10:00:00+05:00`})`;
    const [i] = await tx`select value from engage.identities where customer_id = ${x.id} and kind = 'email_hash'`;
    await tx`insert into engage.suppressions (brand_id, channel, value_hash, customer_id, reason, note) values (${B}, 'email', ${i!.value}, ${x.id}, 'opt_out', 'Demo unsubscribe') on conflict do nothing`;
  }
  // A duplicate the system must NOT merge by itself: a WhatsApp order entered by staff using the same phone as a Shopify customer.
  const target = ids.find((i) => i.arche === 'resin_loyal')!;
  const [tc] = await tx`select c.first_name, ct.phone from engage.customers c join engage.customer_contacts ct on ct.customer_id = c.id where c.id = ${target.id}`;
  const dupCode = await nextCustomerCode(tx, B);
  const [dup] = await tx`insert into engage.customers (brand_id, code, display_name, first_name, acquisition_source, city, country, phone_last4, is_demo, tags)
    values (${B}, ${dupCode}, ${`${tc!.first_name} (WhatsApp)`}, ${tc!.first_name}, 'whatsapp', 'Lahore', 'PK', ${maskedFor(null, tc!.phone).phone_last4}, true, ${['whatsapp-order']}) returning id`;
  await tx`insert into engage.customer_contacts (customer_id, brand_id, phone) values (${dup!.id}, ${B}, ${tc!.phone})`;
  await attachKeys(tx, B, dup!.id, keysFor(null, tc!.phone), 'whatsapp', 'demo WhatsApp order');
  // And two different people who share a common name: never flagged, because names are not an identity key.
  const twin = ids.find((i) => i.arche === 'one_time_old')!;
  const [tw] = await tx`select display_name from engage.customers where id = ${twin.id}`;
  const twinCode = await nextCustomerCode(tx, B);
  const [t2] = await tx`insert into engage.customers (brand_id, code, display_name, first_name, acquisition_source, city, country, email_masked, phone_last4, is_demo)
    values (${B}, ${twinCode}, ${tw!.display_name}, ${String(tw!.display_name).split(' ')[0]}, 'instagram', 'Karachi', 'PK', 'c***@demo.invalid', '0999', true) returning id`;
  await tx`insert into engage.customer_contacts (customer_id, brand_id, email, phone) values (${t2!.id}, ${B}, 'cu999@demo.invalid', '+920000000999')`;
  await attachKeys(tx, B, t2!.id, keysFor('cu999@demo.invalid', '+920000000999'), 'instagram', 'demo lead');

  // Support tickets with realistic timings.
  let tk = 0;
  for (const t of TICKETS) {
    const pool = t.arche ? ids.filter((i) => i.arche === t.arche) : ids.filter((i) => i.orders.length);
    const who = pool[Math.floor(r() * pool.length)]!;
    const order = who.orders.at(-1) ?? null;
    const tri = triage(t.cat, `${t.subject} ${t.msg}`, t.prio ?? 'normal');
    const created = new Date(Date.parse(`${today}T09:00:00+05:00`) - Math.floor((t.state === 'resolved' ? 5 + r() * 80 : r() * 4) * 86400000) - Math.floor(r() * 8) * 3600000);
    const first = t.state === 'escalated' && r() < 0.5 ? null : new Date(created.getTime() + (1 + Math.floor(r() * 20)) * 3600000);
    const resolved = t.state === 'resolved' ? new Date((first ?? created).getTime() + (4 + Math.floor(r() * 60)) * 3600000) : null;
    const [{ code }] = await tx`select engage.next_code(${B}, 'ticket', 'TK', 4) as code` as unknown as [{ code: string }];
    const status = tri.escalate ? 'escalated' : t.state;
    const [row] = await tx`insert into engage.tickets (brand_id, code, customer_id, demo_order_id, subject, category, priority, status, channel, due_at, first_response_at, resolved_at, escalation_reason,
        needs_approval, approval_status, resolution_notes, csat, is_demo, created_at)
      values (${B}, ${code}, ${who.id}, ${order}, ${t.subject}, ${t.cat}, ${tri.priority}, ${status}, ${pick(r, ['whatsapp', 'whatsapp', 'email', 'instagram', 'phone'] as const)}, ${dueAt(created, tri.priority)},
              ${first}, ${resolved}, ${tri.escalate ? tri.reasons.join('; ') : null}, ${t.approval ?? null}, ${t.approval ? (t.state === 'resolved' ? 'approved' : 'pending') : null},
              ${t.state === 'resolved' ? 'Demo: answered with the approved policy and confirmed with the customer.' : null}, ${t.csat ?? null}, true, ${created}) returning id`;
    await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body, created_at) values (${B}, ${row!.id}, 'inbound', ${t.msg}, ${created})`;
    if (first) await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body, created_at) values (${B}, ${row!.id}, 'outbound', 'Demo reply logged by the support team.', ${first})`;
    if (tri.escalate) await tx`insert into engage.ticket_messages (brand_id, ticket_id, direction, body, created_at) values (${B}, ${row!.id}, 'internal', ${`Escalated automatically: ${tri.reasons.join('; ')}. A person must review before any reply.`}, ${created})`;
    tk++;
  }
  // A few internal notes.
  for (const x of ids.filter((i) => i.arche === 'resin_loyal' || i.arche === 'wholesale').slice(0, 6))
    await tx`insert into engage.customer_notes (brand_id, customer_id, body) values (${B}, ${x.id}, ${x.arche === 'wholesale' ? 'Demo: prefers invoices by email, pays within 15 days.' : 'Demo: prefers Roman Urdu on WhatsApp; asked about the larger jar.'})`;
  const stats = await refreshStats(tx, B, today);
  await tx`insert into engage.sync_runs (brand_id, kind, status, stats, finished_at) values (${B}, 'demo', 'succeeded', ${tx.json({ customers: stats.customers, orders: stats.orders, tickets: tk } as never)}, now())`;
  return { customers: stats.customers, orders: stats.orders, tickets: tk };
}

export async function resetEngageDemo(tx: Tx, ctx: Ctx) {
  const [b] = await tx`select is_demo from core.brands where id = ${ctx.brandId}`;
  const [st] = await tx`select is_demo from engage.settings where brand_id = ${ctx.brandId}`;
  if (!b?.is_demo || !st?.is_demo) throw new Error('Reset is only available in a demo workspace');
  await tx`select set_config('engage.allow_erase', 'on', true)`;
  for (const t of ['ticket_messages', 'tickets', 'demo_order_lines', 'demo_orders', 'customer_notes', 'merge_candidates', 'suppressions', 'consent_events', 'customer_stats', 'identities', 'customer_contacts', 'customers', 'sync_runs', 'counters'])
    await tx.unsafe(`delete from engage.${t} where brand_id = $1`, [ctx.brandId]);
  await tx`select set_config('engage.allow_erase', 'off', true)`;
}

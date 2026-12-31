import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { digits, hmacSha256, normalizeEmail, safeEqual } from '@/core/crypto';
import { formatMinor, parseMoney } from '@/modules/profit/money';
import type { LeanShop } from './config';
import { shopifyQuery } from './shopify';
import { allowLocal, leanToken } from './view';

/**
 * The store's own cash-on-delivery order form (docs/COD_FORM.md).
 *
 * The endpoint is public, so nothing from the browser is trusted except what the customer typed about themselves:
 * prices, stock and discounts are read from Shopify here, and the total the customer saw is only compared, never used.
 * Nothing is stored outside Shopify: duplicate, per-phone and per-network limits are worked out from recent orders.
 */
const CURRENCY = 'PKR';
/** Same gateway name as Shopify's checkout, so WhatsApp, courier and ERP treat both kinds of order alike. */
export const COD_GATEWAY = 'Cash on Delivery (COD)';
export const COD_TAG = 'COD form';
/** Delivery is free store-wide. If that changes in Shopify, change it here and in the form's text. */
const SHIPPING_MINOR = 0;
const MIN_FILL_MS = 2500;
const TICKET_MS = 6 * 3600_000;
const DUPLICATE_MS = 15 * 60_000;
const DAY_MS = 86400_000;
/**
 * Multi-pack offers, by variant id: from `q` pieces, `bp` hundredths of a percent off each piece. The form reads them from
 * cod/start, so this is the only place to change them. The Vitality Bundle is already sold below its parts: no extra offer.
 */
const MULTI = [{ q: 2, bp: 1000 }, { q: 3, bp: 1500 }];
export const OFFERS: Record<string, { q: number; bp: number }[]> = { '50959010431138': MULTI, '50969736609954': MULTI }; // Resin 30 g, Power Gummies
/** Whether a discount code also comes off pieces that already have a multi-pack offer. */
export const CODE_ON_OFFERS: boolean = true;
/** Variants that never take a code, whatever Shopify says. Empty: each code's own products decide (SHILAJIT10 leaves out the bundle). */
export const NO_CODE: string[] = [];
/** Price of one piece when `quantity` are bought, rounded down to a whole rupee (the form's script does the same). */
export function offerUnit(variantId: string, priceMinor: number, quantity: number): { unitMinor: number; bp: number } {
  const bp = (OFFERS[variantId] ?? []).filter((o) => quantity >= o.q).reduce((m, o) => Math.max(m, o.bp), 0);
  return { bp, unitMinor: bp ? Number((BigInt(priceMinor) * BigInt(10000 - bp)) / 1000000n) * 100 : priceMinor };
}
const LIMITS = { perPhoneDay: 3, perNetworkDay: 12, storePer10Min: 40 }; // mobile networks share one IP between many people

export type CodError =
  | 'invalid' | 'expired' | 'too_fast' | 'out_of_stock' | 'code_invalid' | 'code_used' | 'total_changed' | 'duplicate' | 'limit' | 'unavailable';
export type CodResult =
  | { ok: true; order: { number: string; totalMinor: number; total: string; currency: string; eventId: string; trackToken: string } }
  | { ok: false; error: CodError; fields?: string[]; quote?: Quote; orderNumber?: string };
export interface Quote { subtotalMinor: number; discountMinor: number; totalMinor: number }

type J = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ── What the customer types ───────────────────────────────────────────────────────────────────────────────
/** Pakistani mobile numbers only (03xx…, 923xx…, +92 3xx…, 3xx…) -> +923XXXXXXXXX. */
export function pkMobile(raw: string): string | null {
  const m = /^(?:0092|92|0)?(3\d{9})$/.exec(digits(raw));
  if (!m || /(\d)\1{6}$/.test(m[1]!)) return null; // 0300 0000000 and the like
  return `+92${m[1]}`;
}
const clean = (s: string) => s.normalize('NFC').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
const noLink = (s: string) => !/https?:|www\.|\.(?:com|net|ru|xyz)\b/i.test(s);
const text = (min: number, max: number) => z.string().max(max * 2).transform(clean).pipe(z.string().min(min).max(max).refine(noLink));
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;

const Input = z.object({
  ticket: z.string().max(200),
  items: z.array(z.object({ variantId: z.coerce.string().regex(/^\d{5,20}$/), quantity: z.number().int().min(1).max(5) })).min(1).max(5),
  firstName: text(2, 40).refine((s) => /\p{L}{2,}/u.test(s)),
  lastName: text(1, 40).refine((s) => /\p{L}/u.test(s)),
  phone: z.string().max(30).transform((s, ctx) => pkMobile(s) ?? (ctx.addIssue({ code: 'custom', message: 'phone' }), z.NEVER)),
  email: z.string().max(120).transform(normalizeEmail).pipe(z.string().regex(EMAIL)),
  address: text(10, 200),
  city: text(2, 60).refine((s) => /\p{L}{2,}/u.test(s)),
  code: z.string().trim().max(40).optional().transform((s) => (s ? s.toUpperCase() : '')),
  expectedTotalMinor: z.number().int().nonnegative(),
  website: z.string().max(200).optional(), // honeypot: hidden from people
  utm: z.record(z.string(), z.string().max(200)).optional(),
});
type Order = z.infer<typeof Input>;

// ── Ticket: proves the form was opened a moment ago, and makes one form fill create at most one order. ────
const sign = (s: LeanShop, body: string) => hmacSha256(s.clientSecret, `cod-ticket|${s.shop}|${body}`, 'hex').slice(0, 40);
export function codTicket(s: LeanShop, now = Date.now()): string {
  const body = `${now}.${randomBytes(12).toString('hex')}`;
  return `${body}.${sign(s, body)}`;
}
export function readTicket(s: LeanShop, ticket: string, now = Date.now()): { age: number; ref: string } | null {
  const [at, nonce, sig] = ticket.split('.');
  if (!at || !nonce || !sig || !safeEqual(sig, sign(s, `${at}.${nonce}`))) return null;
  const age = now - Number(at);
  return age >= 0 && age <= TICKET_MS ? { age, ref: nonce } : null;
}

export function codStart(shop: LeanShop, ip: string | null): { ok: true; ticket: string; offers: typeof OFFERS; codeOnOffers: boolean; noCode: string[] } | { ok: false; error: CodError } {
  if (process.env.MT_COD_FORM_OFF === '1') return { ok: false, error: 'unavailable' };
  if (!allowLocal(`cod-start:${shop.shop}:${ip ?? 'shared'}`, 600, ip ? 120 : 3000)) return { ok: false, error: 'limit' };
  // Get the API token now, while the customer types, so that the order itself is quick.
  void shopifyQuery(shop, '{ shop { id } }', {}).catch(() => {});
  return { ok: true, ticket: codTicket(shop), offers: OFFERS, codeOnOffers: CODE_ON_OFFERS, noCode: NO_CODE };
}

// ── Shopify ───────────────────────────────────────────────────────────────────────────────────────────────
const DISCOUNT = `codeDiscount { __typename ... on DiscountCodeBasic {
    status usageLimit appliesOncePerCustomer asyncUsageCount codes(first: 5, query: $code) { nodes { code asyncUsageCount } } minimumRequirement { __typename } context { __typename }
    customerGets {
      items { __typename ... on DiscountProducts { products(first: 50) { nodes { id } } productVariants(first: 1) { nodes { id } } } }
      value { __typename ... on DiscountPercentage { percentage } ... on DiscountAmount { appliesOnEachItem amount { amount currencyCode } } } } } }`;
export const COD_CODE = `query CodCode($code: String!) { discount: codeDiscountNodeByCode(code: $code) { ${DISCOUNT} } }`;
export const COD_CHECK = `query CodCheck($ids: [ID!]!, $code: String!, $hasCode: Boolean!, $byEmail: String!, $byCode: String!) {
  variants: nodes(ids: $ids) { ... on ProductVariant { id title price availableForSale inventoryQuantity inventoryPolicy product { id title status onlineStoreUrl } } }
  recent: orders(first: 100, sortKey: CREATED_AT, reverse: true) { nodes { ...Seen } }
  discount: codeDiscountNodeByCode(code: $code) @include(if: $hasCode) { ${DISCOUNT} }
  usedByEmail: orders(first: 10, query: $byEmail) @include(if: $hasCode) { nodes { cancelledAt email discountCodes } }
  usedWithCode: orders(first: 250, query: $byCode, sortKey: CREATED_AT, reverse: true) @include(if: $hasCode) { nodes { cancelledAt phone discountCodes shippingAddress { phone } } }
}
fragment Seen on Order { id name createdAt cancelledAt email phone totalPriceSet { shopMoney { amount } } shippingAddress { phone } customAttributes { key value } }`;

export const COD_CREATE = `mutation CodCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
  orderCreate(order: $order, options: $options) { userErrors { field message } order { id name totalPriceSet { shopMoney { amount } } } } }`;

const samePhone = (a: unknown, b: string) => Boolean(a) && digits(String(a)).slice(-10) === digits(b).slice(-10);
const orderPhone = (o: J, p: string) => samePhone(o.phone, p) || samePhone(o.shippingAddress?.phone, p);
const attr = (o: J, key: string) => (o.customAttributes ?? []).find((a: J) => a.key === key)?.value ?? null;
const usesCode = (o: J, code: string) => !o.cancelledAt && (o.discountCodes ?? []).some((c: string) => c.toUpperCase() === code);
const totalOf = (o: J) => parseMoney(o.totalPriceSet.shopMoney.amount, CURRENCY);
const toDecimal = (minor: number) => formatMinor(minor, CURRENCY, { symbol: false }).replace(/,/g, '');
const money = (minor: number) => ({ shopMoney: { amount: toDecimal(minor), currencyCode: CURRENCY } });

/** Shopify gives 10% as 0.1. Whole hundredths of a percent (0.1 -> 1000), so no float reaches the money. */
export const basisPoints = (fraction: number) => parseMoney((fraction * 100).toFixed(2));
/** The form's script rounds the same way (assets/cod-form.js), so both sides agree to the paisa. */
export const percentOf = (minor: number, bp: number) => Number((BigInt(minor) * BigInt(bp) + 5000n) / 10000n);

/** What a code takes off: a percentage, or a fixed amount (once per order, or on `each` piece); on all products or on `products`. */
export interface CodeRate { bp?: number; amountMinor?: number; each?: boolean; products: string[] | null }
const lastId = (gid: unknown) => String(gid).replace(/^.*\//, '');
/** Rules of the code itself. Whether this customer already used it is checked in checkDiscount, once we know who they are. */
function codeRate(c: J | null | undefined): CodeRate | { error: 'code_invalid' } {
  // Only plain "x% off" or "Rs x off" codes for everyone, on all or on named products. Anything cleverer is left to Shopify's checkout.
  const invalid = { error: 'code_invalid' } as const;
  if (c?.__typename !== 'DiscountCodeBasic' || c.status !== 'ACTIVE' || c.minimumRequirement || c.context?.__typename !== 'DiscountBuyerSelectionAll') return invalid;
  const { items, value } = c.customerGets ?? {};
  let products: string[] | null = null;
  if (items?.__typename === 'DiscountProducts') {
    if (items.productVariants?.nodes?.length || !items.products?.nodes?.length) return invalid;
    products = items.products.nodes.map((p: J) => lastId(p.id));
  } else if (items?.__typename !== 'AllDiscountItems') return invalid;
  if (value?.__typename === 'DiscountPercentage') return { bp: basisPoints(Number(value.percentage)), products };
  if (value?.__typename === 'DiscountAmount' && value.amount?.currencyCode === CURRENCY) return { amountMinor: parseMoney(value.amount.amount, CURRENCY), each: Boolean(value.appliesOnEachItem), products };
  return invalid;
}
/** What the code takes off these lines (assets/cod-form.js works it out the same way). */
export function codeOff(rate: CodeRate, lines: { productId: string; unitMinor: number; quantity: number }[]): number {
  const on = lines.filter((l) => !rate.products || rate.products.includes(l.productId));
  const base = on.reduce((t, l) => t + l.unitMinor * l.quantity, 0);
  if (rate.bp !== undefined) return percentOf(base, rate.bp);
  return Math.min(base, (rate.amountMinor ?? 0) * (rate.each ? on.reduce((t, l) => t + l.quantity, 0) : 1));
}

/** Uses of this one code. Email codes share one discount, whose own count adds up every customer's code. */
const uses = (c: J, code: string) => Number(((c.codes?.nodes ?? []).find((n: J) => String(n.code).toUpperCase() === code) ?? c).asyncUsageCount ?? 0);
type Discount = CodeRate | { error: 'code_invalid' | 'code_used' };
function checkDiscount(d: J, input: Order): Discount {
  const c = d.discount?.codeDiscount;
  const rate = codeRate(c);
  if ('error' in rate) return rate;
  const used = (d.usedWithCode?.nodes ?? []).filter((o: J) => usesCode(o, input.code));
  if (c.usageLimit && Math.max(uses(c, input.code), used.length) >= c.usageLimit) return { error: 'code_used' };
  if (c.appliesOncePerCustomer && (used.some((o: J) => orderPhone(o, input.phone)) ||
    (d.usedByEmail?.nodes ?? []).some((o: J) => usesCode(o, input.code) && normalizeEmail(String(o.email ?? '')) === input.email))) return { error: 'code_used' };
  return rate;
}

const CODE = /^[A-Z0-9_-]{2,40}$/;
/** Lets the form show the discounted total before the customer confirms. */
export async function codCode(shop: LeanShop, body: unknown, ip: string | null): Promise<({ ok: true; code: string } & CodeRate) | { ok: false; error: CodError }> {
  if (!allowLocal(`cod-code:${shop.shop}:${ip ?? 'shared'}`, 600, ip ? 30 : 600)) return { ok: false, error: 'limit' };
  const code = String((body as J)?.code ?? '').trim().toUpperCase();
  if (!CODE.test(code)) return { ok: false, error: 'code_invalid' };
  const c = (await shopifyQuery<J>(shop, COD_CODE, { code })).discount?.codeDiscount;
  const rate = codeRate(c);
  if ('error' in rate) return { ok: false, error: rate.error };
  if (c.usageLimit && uses(c, code) >= c.usageLimit) return { ok: false, error: 'code_used' };
  return { ok: true, code, ...rate };
}

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'landing_page'];
const done = (shop: LeanShop, o: J): CodResult => {
  const id = String(o.id).replace(/^.*\//, '');
  const totalMinor = totalOf(o);
  return { ok: true, order: { number: String(o.name), totalMinor, total: toDecimal(totalMinor), currency: CURRENCY, eventId: `cod_${id}`, trackToken: leanToken(shop, id) } };
};

/** One order per ticket, also when the button is tapped twice or the phone's connection drops and the form retries. */
const running = new Map<string, Promise<CodResult>>();

export async function codOrder(shop: LeanShop, body: unknown, ip: string | null, now = Date.now()): Promise<CodResult> {
  if (process.env.MT_COD_FORM_OFF === '1') return { ok: false, error: 'unavailable' };
  if (!allowLocal(`cod-order:${shop.shop}:${ip ?? 'shared'}`, 600, ip ? 30 : 600)) return { ok: false, error: 'limit' };
  const p = Input.safeParse(body);
  if (!p.success) return { ok: false, error: 'invalid', fields: [...new Set(p.error.issues.map((i) => String(i.path[0])))] };
  const input = p.data;
  if (input.website) return { ok: false, error: 'invalid', fields: [] };
  const ticket = readTicket(shop, input.ticket, now);
  if (!ticket) return { ok: false, error: 'expired' };
  if (ticket.age < MIN_FILL_MS) return { ok: false, error: 'too_fast' };

  const key = `${shop.shop}:${ticket.ref}`;
  const busy = running.get(key);
  if (busy) return busy;
  const job = place(shop, input, ticket.ref, ip, now);
  running.set(key, job);
  try { return await job; } finally { running.delete(key); }
}

async function place(shop: LeanShop, input: Order, ref: string, ip: string | null, now: number): Promise<CodResult> {
  const quantities = new Map<string, number>();
  for (const i of input.items) quantities.set(i.variantId, (quantities.get(i.variantId) ?? 0) + i.quantity);
  if (input.code && !CODE.test(input.code)) return { ok: false, error: 'code_invalid' };
  const d = await shopifyQuery<J>(shop, COD_CHECK, {
    ids: [...quantities.keys()].map((v) => `gid://shopify/ProductVariant/${v}`), code: input.code, hasCode: Boolean(input.code),
    byEmail: `discount_code:"${input.code}" AND email:"${input.email}"`, byCode: `discount_code:"${input.code}"`,
  });
  const recent: J[] = d.recent.nodes;

  const already = recent.find((o) => attr(o, 'cod_ref') === ref);
  if (already) return done(shop, already);

  // Price and stock, from Shopify only.
  const variants = new Map<string, J>(d.variants.filter(Boolean).map((v: J) => [String(v.id).replace(/^.*\//, ''), v]));
  let subtotalMinor = 0;
  const codeLines: { productId: string; unitMinor: number; quantity: number }[] = [];
  const units = new Map<string, number>(), offers: string[] = [];
  for (const [id, quantity] of quantities) {
    const v = variants.get(id);
    if (!v?.product || v.product.status !== 'ACTIVE' || !v.product.onlineStoreUrl) return { ok: false, error: 'out_of_stock' };
    if (!v.availableForSale || (v.inventoryPolicy === 'DENY' && v.inventoryQuantity !== null && v.inventoryQuantity < quantity)) return { ok: false, error: 'out_of_stock' };
    const { unitMinor, bp } = offerUnit(id, parseMoney(v.price, CURRENCY), quantity);
    units.set(id, unitMinor);
    if (bp) offers.push(`${clean(String(v.product.title))} x${quantity}: ${bp / 100}% off`);
    subtotalMinor += unitMinor * quantity;
    if ((!bp || CODE_ON_OFFERS) && !NO_CODE.includes(id)) codeLines.push({ productId: lastId(v.product.id), unitMinor, quantity });
  }
  const quote = (discountMinor: number): Quote => ({ subtotalMinor, discountMinor, totalMinor: subtotalMinor - discountMinor + SHIPPING_MINOR });
  let q = quote(0);
  // A code that takes nothing off is not used up: the order is created without it.
  if (input.code && codeLines.length) {
    const c = checkDiscount(d, input);
    if ('error' in c) return { ok: false, error: c.error, quote: q };
    q = quote(codeOff(c, codeLines));
  }
  if (q.totalMinor !== input.expectedTotalMinor) return { ok: false, error: 'total_changed', quote: q };

  // Repeats and floods, from the store's own recent orders (survives restarts, needs no database).
  const age = (o: J) => now - new Date(o.createdAt).getTime();
  const live = recent.filter((o) => !o.cancelledAt);
  const mine = live.filter((o) => orderPhone(o, input.phone));
  const same = mine.find((o) => age(o) < DUPLICATE_MS && totalOf(o) === q.totalMinor);
  if (same) return { ok: false, error: 'duplicate', ...(normalizeEmail(String(same.email ?? '')) === input.email ? { orderNumber: String(same.name) } : {}) };
  const network = ip ? hmacSha256(shop.clientSecret, `cod-net|${ip}`, 'hex').slice(0, 12) : null;
  const fromForm = recent.filter((o) => attr(o, 'cod_ref'));
  if (mine.filter((o) => age(o) < DAY_MS).length >= LIMITS.perPhoneDay ||
    (network && fromForm.filter((o) => age(o) < DAY_MS && attr(o, 'cod_net') === network).length >= LIMITS.perNetworkDay) ||
    fromForm.filter((o) => age(o) < 600_000).length >= LIMITS.storePer10Min) return { ok: false, error: 'limit' };

  const { firstName, lastName } = input;
  const address = { firstName, lastName, address1: input.address, city: input.city, countryCode: 'PK', phone: input.phone };
  const utm = UTM_KEYS.flatMap((k) => (input.utm?.[k] && !input.utm[k].includes('@') ? [{ key: k, value: clean(input.utm[k]) }] : []));
  const order = {
    currency: CURRENCY, email: input.email, phone: input.phone,
    customer: { toUpsert: { email: input.email, firstName, lastName } },
    lineItems: [...quantities].map(([v, quantity]) => ({ variantId: `gid://shopify/ProductVariant/${v}`, quantity, priceSet: money(units.get(v)!) })),
    shippingAddress: address, billingAddress: address,
    shippingLines: [{ title: 'Standard', code: 'Standard', priceSet: money(SHIPPING_MINOR) }],
    // A fixed amount, so the order total is exactly the one shown to the customer.
    ...(q.discountMinor ? { discountCode: { itemFixedDiscountCode: { code: input.code, amountSet: money(q.discountMinor) } } } : {}),
    financialStatus: 'PENDING',
    transactions: [{ kind: 'SALE', status: 'PENDING', gateway: COD_GATEWAY, amountSet: money(q.totalMinor) }],
    tags: [COD_TAG],
    customAttributes: [{ key: 'cod_ref', value: ref }, ...(network ? [{ key: 'cod_net', value: network }] : []), ...(offers.length ? [{ key: 'offer', value: offers.join('; ') }] : []), ...utm],
  };

  let created: J;
  try {
    created = await shopifyQuery<J>(shop, COD_CREATE, { order, options: { inventoryBehaviour: 'DECREMENT_OBEYING_POLICY', sendReceipt: true } }, { write: true });
  } catch (e) {
    // The order may exist although the answer was lost: look before telling the customer that it failed.
    const seen = await shopifyQuery<J>(shop, COD_CHECK, { ids: [], code: '', hasCode: false, byEmail: '', byCode: '' }).catch(() => null);
    const found = seen?.recent.nodes.find((o: J) => attr(o, 'cod_ref') === ref);
    if (found) return done(shop, found);
    throw e;
  }
  const { order: o, userErrors } = created.orderCreate;
  if (!o) {
    // Field names only: Shopify's messages can repeat what the customer typed.
    console.error('cod order refused', shop.shop, JSON.stringify((userErrors ?? []).map((u: J) => u.field)));
    return { ok: false, error: /invent|stock/i.test(JSON.stringify(userErrors)) ? 'out_of_stock' : 'unavailable' };
  }
  if (totalOf(o) !== q.totalMinor) console.error('cod order total differs from the quote', shop.shop, o.name);
  return done(shop, o);
}

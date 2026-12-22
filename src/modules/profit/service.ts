/**
 * Founder-level financial operations ("Record sale", "Add expense", "Pay supplier" ...). Each one validates its
 * input, stores the business transaction, posts the journal through a template, writes the audit trail and queues
 * the Google Sheets mirror. All of them run inside one database transaction supplied by the caller (staffAction for
 * staff, asSystem for integrations), so a failure leaves nothing half-recorded.
 */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { audit } from '@/core/audit';
import { convert, multiplyQty, toMinor } from './money';
import { postEntry, reverseEntry } from './ledger';
import {
  billLines, capitalLines, customerPaymentLines, openingLines, returnLines, saleLines, saleTotals, stockLossLines,
  supplierPaymentLines, transferLines, withdrawalLines, type BillLineIn, type OpeningIn, type SaleLineIn,
  inventoryAdjustmentLines,
} from './templates';
import { enqueueSheetRow } from './sheets/outbox';

export interface Ctx { brandId: string; userId: string | null; today?: string }

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-08');
const minor = z.number().int().safe();
const nonNegMinor = minor.nonnegative();
const qty = z.string().regex(/^\d+(\.\d{1,3})?$/, 'Quantity must be a number').refine((q) => Number(q) > 0, 'Quantity must be more than zero');
const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const source = z.enum(['manual', 'shopify', 'track', 'meta', 'ai', 'csv', 'sheets', 'opening', 'supply']).default('manual');

const PREFIX: Record<string, string> = {
  sale: 'S', expense: 'E', purchase: 'P', asset_purchase: 'A', supplier_payment: 'SP', customer_payment: 'CP', capital: 'C',
  withdrawal: 'W', transfer: 'T', opening_balance: 'OB', return: 'R', stock_loss: 'L', cost_adjustment: 'CA', manual_journal: 'J',
};

async function nextNumber(tx: Tx, brandId: string, kind: string) {
  const [r] = await tx`select profit.next_number(${brandId}, ${'txn:' + kind}) as n`;
  return `${PREFIX[kind]}-${String(r!.n).padStart(4, '0')}`;
}

async function settings(tx: Tx, brandId: string) {
  const [s] = await tx`select reporting_currency, books_locked_through from profit.brand_settings where brand_id = ${brandId}`;
  if (!s) throw new Error('Finance is not set up for this brand yet. Open Madvert Profit setup first.');
  return { currency: String(s.reporting_currency), lockedThrough: s.books_locked_through ? isoDate(s.books_locked_through) : null };
}
export const isoDate = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Returns the existing transaction when an idempotency key repeats (double-clicked form, retried job). */
async function existing(tx: Tx, brandId: string, key: string | null | undefined) {
  if (!key) return null;
  const [r] = await tx`select id from profit.transactions where brand_id = ${brandId} and idempotency_key = ${key}`;
  return (r?.id as string) ?? null;
}

async function moneyAccount(tx: Tx, brandId: string, id: string | null | undefined) {
  if (!id) return null;
  const [a] = await tx`select id from profit.accounts where id = ${id} and brand_id = ${brandId} and report_group = 'money' and not is_archived`;
  if (!a) throw new Error('Choose one of your bank, cash or wallet accounts');
  return id;
}

async function party(tx: Tx, brandId: string, id: string | null | undefined, kind: 'vendor' | 'customer') {
  if (!id) return null;
  const [p] = await tx`select id from profit.parties where id = ${id} and brand_id = ${brandId} and kind = ${kind}`;
  if (!p) throw new Error(`Unknown ${kind}`);
  return id;
}

/** Cost per unit in force on `on` (effective-dated). null = missing, never zero. */
export async function unitCostAsOf(tx: Tx, brandId: string, productId: string, on: string): Promise<number | null> {
  const [r] = await tx`select unit_cost_minor from profit.product_costs where brand_id = ${brandId} and product_id = ${productId}
                       and effective_from <= ${on} order by effective_from desc limit 1`;
  return r ? toMinor(r.unit_cost_minor) : null;
}

async function insertTxn(tx: Tx, ctx: Ctx, kind: string, f: Record<string, unknown>): Promise<{ id: string; number: string }> {
  const number = await nextNumber(tx, ctx.brandId, kind);
  const row = { brand_id: ctx.brandId, number, kind, created_by: ctx.userId, approved_by: ctx.userId, ...f };
  const [t] = await tx`insert into profit.transactions ${tx(row as never)} returning id, number`;
  return { id: t!.id as string, number: t!.number as string };
}

async function finish(tx: Tx, ctx: Ctx, t: { id: string; number: string }, action: string, details: Record<string, unknown>) {
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, actorKind: ctx.userId ? 'user' : 'system', action: `profit.${action}`, entityType: 'transaction', entityId: t.id, details: { number: t.number, ...details } });
  await enqueueSheetRow(tx, ctx.brandId, t.id);
  return t.id;
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------
export const SaleSchema = z.object({
  date, channel: z.enum(['shopify', 'shopify_pos', 'whatsapp', 'instagram', 'phone', 'walk_in', 'wholesale', 'retail_partner', 'bank_transfer', 'etsy', 'website', 'international', 'other']),
  customerId: uuid.optional().nullable(), customerName: optText(160),
  lines: z.array(z.object({ productId: uuid.optional().nullable(), description: optText(200), quantity: qty, unitPriceMinor: nonNegMinor, discountMinor: nonNegMinor.default(0), taxMinor: nonNegMinor.default(0) })).min(1).max(100),
  shippingMinor: nonNegMinor.default(0), paidNowMinor: nonNegMinor.default(0), moneyAccountId: uuid.optional().nullable(),
  paymentMethod: optText(40), reference: optText(80), externalOrderRef: optText(80), notes: optText(1000),
  idempotencyKey: optText(100), sourceSystem: source, sourceRef: optText(120),
});
export type SaleInput = z.input<typeof SaleSchema>;

async function findOrCreateCustomer(tx: Tx, brandId: string, name: string) {
  const [p] = await tx`insert into profit.parties (brand_id, kind, name) values (${brandId}, 'customer', ${name})
                       on conflict (brand_id, kind, lower(name)) do update set name = profit.parties.name returning id`;
  return p!.id as string;
}

export async function recordSale(tx: Tx, ctx: Ctx, input: SaleInput): Promise<string> {
  const d = SaleSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId);
  if (d.externalOrderRef) {
    const [o] = await tx`select number from profit.transactions where brand_id = ${ctx.brandId} and kind = 'sale' and status <> 'void' and lower(external_order_ref) = lower(${d.externalOrderRef})`;
    if (o) throw new Error(`Order ${d.externalOrderRef} is already recorded as sale ${o.number}`);
  }
  const customerId = (await party(tx, ctx.brandId, d.customerId, 'customer')) ?? (d.customerName ? await findOrCreateCustomer(tx, ctx.brandId, d.customerName) : null);
  const moneyId = await moneyAccount(tx, ctx.brandId, d.moneyAccountId);
  const lines: (SaleLineIn & { unitCost: number | null; unitPrice: number })[] = [];
  for (const l of d.lines) {
    let unitCost: number | null = null, physical = true;
    if (l.productId) {
      const [p] = await tx`select kind from profit.products where id = ${l.productId} and brand_id = ${ctx.brandId}`;
      if (!p) throw new Error('Unknown product');
      physical = p.kind === 'physical';
      unitCost = await unitCostAsOf(tx, ctx.brandId, l.productId, d.date);
    }
    lines.push({ productId: l.productId ?? null, description: l.description ?? undefined, quantity: l.quantity, grossMinor: multiplyQty(l.unitPriceMinor, l.quantity),
      discountMinor: l.discountMinor, taxMinor: l.taxMinor, costMinor: unitCost === null ? null : multiplyQty(unitCost, l.quantity), physical, unitCost, unitPrice: l.unitPriceMinor });
  }
  const sale = { lines, shippingMinor: d.shippingMinor, paidNowMinor: d.paidNowMinor, moneyAccountId: moneyId, customerId };
  const totals = saleTotals(sale);
  const jl = saleLines(sale);
  const t = await insertTxn(tx, ctx, 'sale', {
    txn_date: d.date, party_id: customerId, money_account_id: moneyId, channel: d.channel, payment_method: d.paymentMethod, reference: d.reference,
    external_order_ref: d.externalOrderRef, currency, total_minor: totals.total, tax_minor: totals.tax, paid_now_minor: d.paidNowMinor,
    cost_status: totals.costMissing ? 'missing' : 'complete', source_system: d.sourceSystem, source_ref: d.sourceRef, idempotency_key: d.idempotencyKey,
    notes: d.notes, details: tx.json({ gross: totals.gross, discount: totals.discount, net: totals.net, shipping: totals.shipping, cost: totals.cost } as never),
  });
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    await tx`insert into profit.transaction_lines (transaction_id, brand_id, line_no, product_id, description, quantity, unit_amount_minor, discount_minor, tax_minor, amount_minor, unit_cost_minor)
             values (${t.id}, ${ctx.brandId}, ${i + 1}, ${l.productId}, ${l.description ?? null}, ${l.quantity}, ${l.unitPrice}, ${l.discountMinor}, ${l.taxMinor}, ${l.grossMinor - l.discountMinor}, ${l.unitCost})`;
  }
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `Sale ${t.number}${d.externalOrderRef ? ` (order ${d.externalOrderRef})` : ''}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, 'sale.recorded', { total: totals.total, costMissing: totals.costMissing });
}

// ---------------------------------------------------------------------------
// Expenses, inventory purchases, asset purchases
// ---------------------------------------------------------------------------
export const BillSchema = z.object({
  date, vendorId: uuid.optional().nullable(), vendorName: optText(160),
  lines: z.array(z.object({ categoryId: uuid, amountMinor: nonNegMinor, taxMinor: nonNegMinor.default(0), description: optText(200), productId: uuid.optional().nullable() })).min(1).max(100),
  taxRecoverable: z.boolean().default(false),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(), fxRate: z.string().regex(/^\d+(\.\d{1,10})?$/).optional(),
  paymentStatus: z.enum(['paid', 'unpaid', 'partial']), paidNowMinor: nonNegMinor.default(0), moneyAccountId: uuid.optional().nullable(),
  dueDate: date.optional().nullable(), reference: optText(80), paymentReference: optText(80), paymentMethod: optText(40), notes: optText(1000),
  idempotencyKey: optText(100), sourceSystem: source, sourceRef: optText(120), approvalStatus: z.enum(['approved', 'pending']).default('approved'),
});
export type BillInput = z.input<typeof BillSchema>;

async function findOrCreateVendor(tx: Tx, brandId: string, name: string) {
  const [p] = await tx`insert into profit.parties (brand_id, kind, name, vendor_type) values (${brandId}, 'vendor', ${name}, 'other')
                       on conflict (brand_id, kind, lower(name)) do update set name = profit.parties.name returning id`;
  return p!.id as string;
}

export async function recordBill(tx: Tx, ctx: Ctx, input: BillInput): Promise<string> {
  const d = BillSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency: rc } = await settings(tx, ctx.brandId);
  const cur = d.currency ?? rc;
  if (cur !== rc && !d.fxRate) throw new Error(`Enter the exchange rate (1 ${cur} = ? ${rc})`);
  const rate = cur === rc ? '1' : d.fxRate!;
  const vendorId = (await party(tx, ctx.brandId, d.vendorId, 'vendor')) ?? (d.vendorName ? await findOrCreateVendor(tx, ctx.brandId, d.vendorName) : null);
  const cats = await tx`select id, treatment, account_id, name from profit.categories where brand_id = ${ctx.brandId} and id in ${tx(d.lines.map((l) => l.categoryId))}`;
  const byId = new Map(cats.map((c) => [c.id as string, c]));
  const treatments = new Set<string>();
  const lines: BillLineIn[] = d.lines.map((l) => {
    const c = byId.get(l.categoryId); if (!c) throw new Error('Unknown category');
    treatments.add(c.treatment);
    return { accountId: c.account_id, categoryId: l.categoryId, amountMinor: convert(l.amountMinor, rate, cur, rc), taxMinor: convert(l.taxMinor, rate, cur, rc),
      taxRecoverable: d.taxRecoverable, productId: l.productId ?? null, description: l.description };
  });
  const kind = treatments.size === 1 && treatments.has('inventory') ? 'purchase' : treatments.size === 1 && treatments.has('asset') ? 'asset_purchase' : 'expense';
  const originalTotal = d.lines.reduce((s, l) => s + l.amountMinor + l.taxMinor, 0);
  const total = lines.reduce((s, l) => s + l.amountMinor + l.taxMinor, 0);
  const paidNow = d.paymentStatus === 'paid' ? total : d.paymentStatus === 'unpaid' ? 0 : d.paidNowMinor;
  if (d.paymentStatus === 'partial' && (paidNow <= 0 || paidNow >= total)) throw new Error('For a partly paid bill, enter an amount between zero and the total');
  const moneyId = await moneyAccount(tx, ctx.brandId, d.moneyAccountId);
  const bill = { lines, paidNowMinor: paidNow, moneyAccountId: moneyId, vendorId, originalCurrency: cur === rc ? null : cur, originalTotal: cur === rc ? null : originalTotal };
  const jl = billLines(bill); // validates before anything is stored
  const pending = d.approvalStatus === 'pending';
  const t = await insertTxn(tx, ctx, kind, {
    txn_date: d.date, party_id: vendorId, category_id: d.lines[0]!.categoryId, money_account_id: moneyId, payment_method: d.paymentMethod, reference: d.reference,
    payment_reference: d.paymentReference, currency: cur, fx_rate: rate, original_total_minor: originalTotal, total_minor: total,
    tax_minor: lines.reduce((s, l) => s + l.taxMinor, 0), paid_now_minor: paidNow, due_date: d.dueDate ?? null, status: pending ? 'pending_approval' : 'posted',
    approval_status: d.approvalStatus, approved_by: pending ? null : ctx.userId, source_system: d.sourceSystem, source_ref: d.sourceRef,
    idempotency_key: d.idempotencyKey, notes: d.notes, details: tx.json({ taxRecoverable: d.taxRecoverable, paymentStatus: d.paymentStatus } as never),
  });
  for (let i = 0; i < d.lines.length; i++) {
    const l = d.lines[i]!, L = lines[i]!;
    await tx`insert into profit.transaction_lines (transaction_id, brand_id, line_no, category_id, product_id, description, amount_minor, tax_minor, unit_amount_minor)
             values (${t.id}, ${ctx.brandId}, ${i + 1}, ${l.categoryId}, ${l.productId ?? null}, ${l.description ?? null}, ${L.amountMinor}, ${L.taxMinor}, ${L.amountMinor})`;
  }
  if (!pending) {
    await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `${kind === 'purchase' ? 'Purchase' : kind === 'asset_purchase' ? 'Asset purchase' : 'Expense'} ${t.number}${d.reference ? ` (${d.reference})` : ''}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
    return finish(tx, ctx, t, `${kind}.recorded`, { total });
  }
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: `profit.${kind}.drafted`, entityType: 'transaction', entityId: t.id, details: { number: t.number, total } });
  return t.id;
}

/** Approves a pending (e.g. AI-prepared) bill: posts it exactly as if it had been entered by hand. */
export async function approveTransaction(tx: Tx, ctx: Ctx, id: string): Promise<void> {
  const [t] = await tx`select * from profit.transactions where id = ${id} and brand_id = ${ctx.brandId} for update`;
  if (!t) throw new Error('Not found');
  if (t.status !== 'pending_approval') throw new Error('Only transactions waiting for approval can be approved');
  const lines = await tx`select l.*, c.account_id from profit.transaction_lines l join profit.categories c on c.id = l.category_id where l.transaction_id = ${id} order by line_no`;
  const recoverable = Boolean(t.details?.taxRecoverable);
  const jl = billLines({ lines: lines.map((l) => ({ accountId: l.account_id, categoryId: l.category_id, amountMinor: toMinor(l.amount_minor), taxMinor: toMinor(l.tax_minor), taxRecoverable: recoverable, productId: l.product_id, description: l.description })),
    paidNowMinor: toMinor(t.paid_now_minor), moneyAccountId: t.money_account_id, vendorId: t.party_id });
  await postEntry(tx, { brandId: ctx.brandId, date: isoDate(t.txn_date), description: `Expense ${t.number}${t.reference ? ` (${t.reference})` : ''}`, transactionId: id, lines: jl, createdBy: ctx.userId });
  await tx`update profit.transactions set status = 'posted', approval_status = 'approved', approved_by = ${ctx.userId} where id = ${id}`;
  await finish(tx, ctx, { id, number: t.number }, 'transaction.approved', {});
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------
/** Outstanding amount of a bill or sale = total − paid at creation − allocations (payments, credits). */
export async function openDocuments(tx: Tx, brandId: string, partyId: string, kinds: string[]) {
  const rows = await tx`
    select t.id, t.number, t.txn_date, t.due_date, t.total_minor, t.currency, t.reference,
           t.total_minor - t.paid_now_minor - coalesce((select sum(a.amount_minor) from profit.allocations a where a.document_id = t.id), 0) as outstanding
      from profit.transactions t
     where t.brand_id = ${brandId} and t.party_id = ${partyId} and t.kind in ${tx(kinds)} and t.status = 'posted'
     order by t.txn_date, t.number`;
  return rows.map((r) => ({ id: r.id as string, number: r.number as string, date: isoDate(r.txn_date), dueDate: r.due_date ? isoDate(r.due_date) : null,
    total: toMinor(r.total_minor), outstanding: toMinor(r.outstanding), currency: r.currency as string, reference: r.reference as string | null })).filter((r) => r.outstanding > 0);
}

const BILL_KINDS = ['expense', 'purchase', 'asset_purchase', 'opening_balance'];

export const SupplierPaymentSchema = z.object({
  date, vendorId: uuid, moneyAccountId: uuid, amountMinor: nonNegMinor.refine((n) => n > 0, 'Amount must be more than zero'), feeMinor: nonNegMinor.default(0),
  allocations: z.array(z.object({ documentId: uuid, amountMinor: nonNegMinor, settleInFull: z.boolean().default(false) })).optional(),
  reference: optText(80), paymentMethod: optText(40), notes: optText(1000), idempotencyKey: optText(100),
});

export async function paySupplier(tx: Tx, ctx: Ctx, input: z.input<typeof SupplierPaymentSchema>): Promise<string> {
  const d = SupplierPaymentSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId);
  await party(tx, ctx.brandId, d.vendorId, 'vendor');
  await moneyAccount(tx, ctx.brandId, d.moneyAccountId);
  const open = await openDocuments(tx, ctx.brandId, d.vendorId, BILL_KINDS);
  const byId = new Map(open.map((o) => [o.id, o]));
  let allocs: { documentId: string; amountMinor: number; clearsMinor: number }[];
  if (d.allocations?.length) {
    allocs = d.allocations.map((a) => {
      const doc = byId.get(a.documentId); if (!doc) throw new Error('That bill is not open for this vendor');
      if (!a.settleInFull && a.amountMinor > doc.outstanding) throw new Error(`Bill ${doc.number} has only ${doc.outstanding} outstanding`);
      if (a.settleInFull && doc.currency === currency) throw new Error('"Settle in full" is only for foreign-currency bills');
      return { documentId: a.documentId, amountMinor: a.amountMinor, clearsMinor: a.settleInFull ? doc.outstanding : a.amountMinor };
    });
  } else {
    // Oldest bills first.
    let left = d.amountMinor; allocs = [];
    for (const o of open) { if (left <= 0) break; const a = Math.min(left, o.outstanding); allocs.push({ documentId: o.id, amountMinor: a, clearsMinor: a }); left -= a; }
  }
  const jl = supplierPaymentLines({ vendorId: d.vendorId, moneyAccountId: d.moneyAccountId, amountMinor: d.amountMinor, feeMinor: d.feeMinor, allocations: allocs });
  const t = await insertTxn(tx, ctx, 'supplier_payment', { txn_date: d.date, party_id: d.vendorId, money_account_id: d.moneyAccountId, currency, total_minor: d.amountMinor,
    paid_now_minor: d.amountMinor, payment_reference: d.reference, payment_method: d.paymentMethod, notes: d.notes, idempotency_key: d.idempotencyKey,
    details: tx.json({ feeMinor: d.feeMinor } as never) });
  for (const a of allocs) if (a.clearsMinor > 0) await tx`insert into profit.allocations (brand_id, payment_id, document_id, amount_minor) values (${ctx.brandId}, ${t.id}, ${a.documentId}, ${a.clearsMinor})`;
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `Supplier payment ${t.number}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, 'supplier_payment.recorded', { amount: d.amountMinor, bills: allocs.length });
}

export const CustomerPaymentSchema = z.object({
  date, customerId: uuid, moneyAccountId: uuid, amountMinor: nonNegMinor.refine((n) => n > 0, 'Amount must be more than zero'),
  allocations: z.array(z.object({ documentId: uuid, amountMinor: nonNegMinor })).optional(),
  reference: optText(80), paymentMethod: optText(40), notes: optText(1000), idempotencyKey: optText(100),
});

export async function receivePayment(tx: Tx, ctx: Ctx, input: z.input<typeof CustomerPaymentSchema>): Promise<string> {
  const d = CustomerPaymentSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId);
  await party(tx, ctx.brandId, d.customerId, 'customer');
  await moneyAccount(tx, ctx.brandId, d.moneyAccountId);
  const open = await openDocuments(tx, ctx.brandId, d.customerId, ['sale', 'opening_balance']);
  const byId = new Map(open.map((o) => [o.id, o]));
  let allocs: { documentId: string; amountMinor: number }[];
  if (d.allocations?.length) {
    allocs = d.allocations.map((a) => { const doc = byId.get(a.documentId); if (!doc) throw new Error('That sale is not open for this customer'); if (a.amountMinor > doc.outstanding) throw new Error(`Sale ${doc.number} has only ${doc.outstanding} outstanding`); return a; });
  } else {
    let left = d.amountMinor; allocs = [];
    for (const o of open) { if (left <= 0) break; const a = Math.min(left, o.outstanding); allocs.push({ documentId: o.id, amountMinor: a }); left -= a; }
  }
  const jl = customerPaymentLines({ customerId: d.customerId, moneyAccountId: d.moneyAccountId, amountMinor: d.amountMinor, allocations: allocs });
  const t = await insertTxn(tx, ctx, 'customer_payment', { txn_date: d.date, party_id: d.customerId, money_account_id: d.moneyAccountId, currency, total_minor: d.amountMinor,
    paid_now_minor: d.amountMinor, payment_reference: d.reference, payment_method: d.paymentMethod, notes: d.notes, idempotency_key: d.idempotencyKey });
  for (const a of allocs) if (a.amountMinor > 0) await tx`insert into profit.allocations (brand_id, payment_id, document_id, amount_minor) values (${ctx.brandId}, ${t.id}, ${a.documentId}, ${a.amountMinor})`;
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `Payment received ${t.number}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, 'customer_payment.recorded', { amount: d.amountMinor });
}

// ---------------------------------------------------------------------------
// Owner money, transfers, opening balances
// ---------------------------------------------------------------------------
export const SimpleMoneySchema = z.object({ date, moneyAccountId: uuid, amountMinor: nonNegMinor.refine((n) => n > 0, 'Amount must be more than zero'), notes: optText(1000), idempotencyKey: optText(100) });

export async function addCapital(tx: Tx, ctx: Ctx, input: z.input<typeof SimpleMoneySchema>) {
  const d = SimpleMoneySchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId); await moneyAccount(tx, ctx.brandId, d.moneyAccountId);
  const t = await insertTxn(tx, ctx, 'capital', { txn_date: d.date, money_account_id: d.moneyAccountId, currency, total_minor: d.amountMinor, paid_now_minor: d.amountMinor, notes: d.notes, idempotency_key: d.idempotencyKey });
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `Owner capital ${t.number}`, transactionId: t.id, lines: capitalLines(d.moneyAccountId, d.amountMinor), createdBy: ctx.userId });
  return finish(tx, ctx, t, 'capital.added', { amount: d.amountMinor });
}

export async function ownerWithdrawal(tx: Tx, ctx: Ctx, input: z.input<typeof SimpleMoneySchema>) {
  const d = SimpleMoneySchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId); await moneyAccount(tx, ctx.brandId, d.moneyAccountId);
  const t = await insertTxn(tx, ctx, 'withdrawal', { txn_date: d.date, money_account_id: d.moneyAccountId, currency, total_minor: d.amountMinor, paid_now_minor: d.amountMinor, notes: d.notes, idempotency_key: d.idempotencyKey });
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `Owner withdrawal ${t.number}`, transactionId: t.id, lines: withdrawalLines(d.moneyAccountId, d.amountMinor), createdBy: ctx.userId });
  return finish(tx, ctx, t, 'withdrawal.recorded', { amount: d.amountMinor });
}

export const TransferSchema = SimpleMoneySchema.extend({ toAccountId: uuid, feeMinor: nonNegMinor.default(0) });
export async function transferMoney(tx: Tx, ctx: Ctx, input: z.input<typeof TransferSchema>) {
  const d = TransferSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId);
  await moneyAccount(tx, ctx.brandId, d.moneyAccountId); await moneyAccount(tx, ctx.brandId, d.toAccountId);
  const jl = transferLines(d.moneyAccountId, d.toAccountId, d.amountMinor, d.feeMinor);
  const t = await insertTxn(tx, ctx, 'transfer', { txn_date: d.date, money_account_id: d.moneyAccountId, to_account_id: d.toAccountId, currency, total_minor: d.amountMinor, paid_now_minor: d.amountMinor, notes: d.notes, idempotency_key: d.idempotencyKey, details: tx.json({ feeMinor: d.feeMinor } as never) });
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `Transfer ${t.number}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, 'transfer.recorded', { amount: d.amountMinor });
}

export const OpeningSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('money'), accountId: uuid, amountMinor: minor }),
  z.object({ kind: z.literal('inventory'), amountMinor: nonNegMinor }),
  z.object({ kind: z.literal('asset'), amountMinor: nonNegMinor }),
  z.object({ kind: z.literal('payable'), vendorId: uuid, amountMinor: nonNegMinor, reference: optText(80), dueDate: date.optional().nullable() }),
  z.object({ kind: z.literal('receivable'), customerId: uuid, amountMinor: nonNegMinor, reference: optText(80) }),
]);
export async function recordOpeningBalance(tx: Tx, ctx: Ctx, date_: string, input: z.input<typeof OpeningSchema>) {
  const day = date.parse(date_);
  const d = OpeningSchema.parse(input);
  const { currency } = await settings(tx, ctx.brandId);
  if (d.kind === 'money') await moneyAccount(tx, ctx.brandId, d.accountId);
  const partyId = d.kind === 'payable' ? await party(tx, ctx.brandId, d.vendorId, 'vendor') : d.kind === 'receivable' ? await party(tx, ctx.brandId, d.customerId, 'customer') : null;
  const jl = openingLines(d as OpeningIn);
  const t = await insertTxn(tx, ctx, 'opening_balance', { txn_date: day, party_id: partyId, money_account_id: d.kind === 'money' ? d.accountId : null, currency,
    total_minor: Math.abs(d.amountMinor), source_system: 'opening', reference: 'reference' in d ? d.reference : null, due_date: d.kind === 'payable' ? d.dueDate ?? null : null,
    details: tx.json({ openingKind: d.kind } as never) });
  await postEntry(tx, { brandId: ctx.brandId, date: day, description: `Opening balance (${d.kind}) ${t.number}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, 'opening_balance.recorded', { kind: d.kind, amount: d.amountMinor });
}

// ---------------------------------------------------------------------------
// Returns and stock losses
// ---------------------------------------------------------------------------
export const ReturnSchema = z.object({
  date, saleId: uuid, returnType: z.enum(['customer_return', 'rto', 'cancellation', 'refund_only']),
  lines: z.array(z.object({ saleLineId: uuid, quantity: qty, refundMinor: nonNegMinor, taxRefundMinor: nonNegMinor.default(0), condition: z.enum(['resalable', 'damaged', 'expired', 'lost']) })).max(100),
  shippingRefundMinor: nonNegMinor.default(0), settlement: z.enum(['refund', 'reduce_receivable', 'none']), moneyAccountId: uuid.optional().nullable(),
  reason: optText(300), notes: optText(1000), idempotencyKey: optText(100),
});

export async function recordReturn(tx: Tx, ctx: Ctx, input: z.input<typeof ReturnSchema>): Promise<string> {
  const d = ReturnSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId);
  const [sale] = await tx`select id, number, party_id, total_minor, paid_now_minor, details from profit.transactions where id = ${d.saleId} and brand_id = ${ctx.brandId} and kind = 'sale' and status = 'posted' for update`;
  if (!sale) throw new Error('Sale not found');
  const moneyId = await moneyAccount(tx, ctx.brandId, d.moneyAccountId);
  const saleLinesRows = await tx`
    select l.id, l.product_id, l.quantity, l.amount_minor, l.tax_minor, l.unit_cost_minor,
           coalesce((select sum(r.quantity) from profit.transaction_lines r join profit.transactions rt on rt.id = r.transaction_id
                      where rt.related_transaction_id = ${d.saleId} and rt.status = 'posted' and r.source_line_id = l.id), 0) as returned_qty,
           coalesce((select sum(r.amount_minor) from profit.transaction_lines r join profit.transactions rt on rt.id = r.transaction_id
                      where rt.related_transaction_id = ${d.saleId} and rt.status = 'posted' and r.source_line_id = l.id), 0) as refunded
      from profit.transaction_lines l where l.transaction_id = ${d.saleId}`;
  const byId = new Map(saleLinesRows.map((r) => [r.id as string, r]));
  const lines = d.lines.map((l) => {
    const s = byId.get(l.saleLineId); if (!s) throw new Error('That line is not part of the sale');
    const left = Number(s.quantity) - Number(s.returned_qty);
    if (Number(l.quantity) > left + 1e-9) throw new Error(`Only ${left} left to return on that line`);
    const refundable = toMinor(s.amount_minor) - toMinor(s.refunded);
    if (l.refundMinor > refundable) throw new Error('Refund is more than what remains of the line amount');
    const cost = s.unit_cost_minor === null ? null : multiplyQty(toMinor(s.unit_cost_minor), l.quantity);
    return { ...l, productId: s.product_id as string | null, costMinor: cost, unitCost: s.unit_cost_minor === null ? null : toMinor(s.unit_cost_minor) };
  });
  const settle = lines.reduce((s, l) => s + l.refundMinor + l.taxRefundMinor, 0) + d.shippingRefundMinor;
  if (d.settlement === 'reduce_receivable') {
    const [o] = await tx`select ${toMinor(sale.total_minor) - toMinor(sale.paid_now_minor)}::bigint - coalesce(sum(amount_minor), 0) as outstanding from profit.allocations where document_id = ${d.saleId}`;
    if (settle > toMinor(o!.outstanding)) throw new Error('The amount is more than what the customer still owes on this sale; record a refund instead');
  }
  const jl = returnLines({ lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity, refundMinor: l.refundMinor, taxRefundMinor: l.taxRefundMinor, costMinor: l.costMinor, condition: l.condition })),
    shippingRefundMinor: d.shippingRefundMinor, settlement: d.settlement, moneyAccountId: moneyId, customerId: sale.party_id });
  const t = await insertTxn(tx, ctx, 'return', { txn_date: d.date, party_id: sale.party_id, money_account_id: moneyId, related_transaction_id: d.saleId, currency,
    total_minor: settle, paid_now_minor: d.settlement === 'refund' ? settle : 0, notes: d.notes, idempotency_key: d.idempotencyKey,
    cost_status: lines.some((l) => l.costMinor === null) ? 'missing' : 'complete',
    details: tx.json({ returnType: d.returnType, reason: d.reason, settlement: d.settlement, shippingRefund: d.shippingRefundMinor } as never) });
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    await tx`insert into profit.transaction_lines (transaction_id, brand_id, line_no, product_id, source_line_id, quantity, amount_minor, tax_minor, unit_cost_minor, condition)
             values (${t.id}, ${ctx.brandId}, ${i + 1}, ${l.productId}, ${l.saleLineId}, ${l.quantity}, ${l.refundMinor}, ${l.taxRefundMinor}, ${l.unitCost}, ${l.condition})`;
  }
  if (d.settlement === 'reduce_receivable' && settle > 0) await tx`insert into profit.allocations (brand_id, payment_id, document_id, amount_minor) values (${ctx.brandId}, ${t.id}, ${d.saleId}, ${settle})`;
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `${d.returnType === 'rto' ? 'Return to origin' : d.returnType === 'cancellation' ? 'Cancellation' : 'Return'} ${t.number} of sale ${sale.number}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, 'return.recorded', { sale: sale.number, refund: settle, type: d.returnType });
}

export const StockLossSchema = z.object({
  date, lines: z.array(z.object({ productId: uuid, quantity: qty, condition: z.enum(['damaged', 'expired', 'lost']) })).min(1).max(50),
  reason: optText(300), idempotencyKey: optText(100),
});
export async function recordStockLoss(tx: Tx, ctx: Ctx, input: z.input<typeof StockLossSchema>) {
  const d = StockLossSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  const { currency } = await settings(tx, ctx.brandId);
  const items: { productId: string; costMinor: number; unit: number; quantity: string; condition: string }[] = [];
  for (const l of d.lines) {
    const unit = await unitCostAsOf(tx, ctx.brandId, l.productId, d.date);
    if (unit === null) throw new Error('Add a product cost first: a loss with no known cost cannot be valued');
    items.push({ productId: l.productId, costMinor: multiplyQty(unit, l.quantity), unit, quantity: l.quantity, condition: l.condition });
  }
  const jl = stockLossLines(items);
  const total = items.reduce((s, i) => s + i.costMinor, 0);
  const t = await insertTxn(tx, ctx, 'stock_loss', { txn_date: d.date, currency, total_minor: total, idempotency_key: d.idempotencyKey, cost_status: 'complete', notes: d.reason });
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    await tx`insert into profit.transaction_lines (transaction_id, brand_id, line_no, product_id, quantity, amount_minor, unit_cost_minor, condition)
             values (${t.id}, ${ctx.brandId}, ${i + 1}, ${it.productId}, ${it.quantity}, ${it.costMinor}, ${it.unit}, ${it.condition})`;
  }
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `Stock loss ${t.number}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, 'stock_loss.recorded', { total });
}

/**
 * Inventory value adjustments that are not tied to a Profit product cost, used by Madvert Supply (supply.finance.v1):
 * - write_off: materials (raw, packaging) damaged, expired, lost or wasted in production. Dr Write-offs, Cr Inventory.
 * - capitalise: direct production costs first recorded as an expense (e.g. production labour) that become part of
 *   finished stock. Dr Inventory, Cr the expense category's account.
 * The caller supplies the value (Supply values materials at its own recorded purchase cost); Profit checks, posts and audits.
 */
export const InventoryAdjustmentSchema = z.object({
  date, adjustment: z.enum(['write_off', 'capitalise']), amountMinor: minor.positive(),
  categoryId: uuid.optional().nullable(), productId: uuid.optional().nullable(),
  reason: z.string().trim().min(3, 'Give a reason').max(300),
  idempotencyKey: optText(100), sourceSystem: source, sourceRef: optText(120),
}).refine((d) => d.adjustment !== 'capitalise' || d.categoryId, { message: 'Choose the expense category the production cost was recorded in', path: ['categoryId'] });
export async function recordInventoryAdjustment(tx: Tx, ctx: Ctx, input: z.input<typeof InventoryAdjustmentSchema>) {
  const d = InventoryAdjustmentSchema.parse(input);
  const dup = await existing(tx, ctx.brandId, d.idempotencyKey); if (dup) return dup;
  if (d.sourceRef) {
    const [r] = await tx`select id from profit.transactions where brand_id = ${ctx.brandId} and source_system = ${d.sourceSystem} and source_ref = ${d.sourceRef}`;
    if (r) return r.id as string;
  }
  const { currency } = await settings(tx, ctx.brandId);
  let counter: string | null = null;
  if (d.adjustment === 'capitalise') {
    const [c] = await tx`select account_id, treatment from profit.categories where id = ${d.categoryId!} and brand_id = ${ctx.brandId}`;
    if (!c) throw new Error('Unknown category');
    if (c.treatment !== 'expense') throw new Error('Only costs recorded as expenses can be moved into stock');
    counter = c.account_id as string;
  }
  if (d.productId) {
    const [p] = await tx`select 1 from profit.products where id = ${d.productId} and brand_id = ${ctx.brandId}`;
    if (!p) throw new Error('Unknown product');
  }
  const jl = inventoryAdjustmentLines({ adjustment: d.adjustment, amountMinor: d.amountMinor, counterAccountId: counter, productId: d.productId ?? null, categoryId: d.categoryId ?? null });
  const t = await insertTxn(tx, ctx, 'cost_adjustment', { txn_date: d.date, currency, total_minor: d.amountMinor, category_id: d.categoryId ?? null, idempotency_key: d.idempotencyKey,
    source_system: d.sourceSystem, source_ref: d.sourceRef, cost_status: 'complete', notes: d.reason, details: { adjustment: d.adjustment } });
  await postEntry(tx, { brandId: ctx.brandId, date: d.date, description: `${d.adjustment === 'write_off' ? 'Stock write-off' : 'Production cost moved to stock'} ${t.number}`, transactionId: t.id, lines: jl, createdBy: ctx.userId });
  return finish(tx, ctx, t, `inventory_adjustment.${d.adjustment}`, { amount: d.amountMinor, source: d.sourceSystem });
}

// ---------------------------------------------------------------------------
// Products and costs
// ---------------------------------------------------------------------------
export const ProductSchema = z.object({ sku: z.string().trim().min(1).max(80), name: z.string().trim().min(1).max(160), kind: z.enum(['physical', 'digital', 'custom']).default('physical'), defaultPriceMinor: nonNegMinor.optional().nullable() });
export async function upsertProduct(tx: Tx, ctx: Ctx, input: z.input<typeof ProductSchema>) {
  const d = ProductSchema.parse(input);
  const [p] = await tx`insert into profit.products (brand_id, sku, name, kind, default_price_minor) values (${ctx.brandId}, ${d.sku}, ${d.name}, ${d.kind}, ${d.defaultPriceMinor ?? null})
                       on conflict (brand_id, sku) do update set name = excluded.name, kind = excluded.kind, default_price_minor = excluded.default_price_minor returning id`;
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'profit.product.saved', entityType: 'product', entityId: p!.id, details: { sku: d.sku } });
  return p!.id as string;
}

export const COST_COMPONENTS = ['raw_material', 'manufacturing_labor', 'processing', 'packaging', 'labels', 'lab_testing', 'inbound_transport', 'import_duties', 'nonrecoverable_tax', 'waste_allowance', 'other'] as const;
export const ProductCostSchema = z.object({ productId: uuid, effectiveFrom: date, components: z.partialRecord(z.enum(COST_COMPONENTS), nonNegMinor), notes: optText(500) });
/** Sets the unit cost from a date. Past sales keep the cost they were recorded with. */
export async function setProductCost(tx: Tx, ctx: Ctx, input: z.input<typeof ProductCostSchema>) {
  const d = ProductCostSchema.parse(input);
  const [p] = await tx`select id from profit.products where id = ${d.productId} and brand_id = ${ctx.brandId}`;
  if (!p) throw new Error('Unknown product');
  const unit = Object.values(d.components).reduce((s, v) => s + (v ?? 0), 0);
  await tx`insert into profit.product_costs (brand_id, product_id, effective_from, unit_cost_minor, components, notes, created_by)
           values (${ctx.brandId}, ${d.productId}, ${d.effectiveFrom}, ${unit}, ${tx.json(d.components as never)}, ${d.notes}, ${ctx.userId})
           on conflict (product_id, effective_from) do update set unit_cost_minor = excluded.unit_cost_minor, components = excluded.components, notes = excluded.notes`;
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'profit.product_cost.set', entityType: 'product', entityId: d.productId, details: { effectiveFrom: d.effectiveFrom, unit } });
  return unit;
}

// ---------------------------------------------------------------------------
// Parties and money accounts
// ---------------------------------------------------------------------------
export const PartySchema = z.object({
  kind: z.enum(['vendor', 'customer']), name: z.string().trim().min(1).max(160),
  vendorType: z.enum(['raw_material', 'finished_goods', 'packaging', 'manufacturing', 'transport', 'courier', 'influencer', 'creator', 'employee', 'freelancer', 'agency', 'software', 'advertising', 'other']).optional().nullable(),
  contactName: optText(120), phone: optText(40), email: z.string().trim().email().optional().nullable().or(z.literal('')).transform((v) => v || null),
  address: optText(300), paymentTermsDays: z.number().int().min(0).max(365).optional().nullable(), notes: optText(1000),
});
export async function createParty(tx: Tx, ctx: Ctx, input: z.input<typeof PartySchema>) {
  const d = PartySchema.parse(input);
  const [p] = await tx`insert into profit.parties (brand_id, kind, vendor_type, name, contact_name, phone, email, address, payment_terms_days, notes)
                       values (${ctx.brandId}, ${d.kind}, ${d.kind === 'vendor' ? d.vendorType ?? 'other' : null}, ${d.name}, ${d.contactName}, ${d.phone}, ${d.email}, ${d.address}, ${d.paymentTermsDays ?? null}, ${d.notes})
                       on conflict (brand_id, kind, lower(name)) do nothing returning id`;
  if (!p) throw new Error(`A ${d.kind} called "${d.name}" already exists`);
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: `profit.${d.kind}.created`, entityType: 'party', entityId: p.id, details: { name: d.name } });
  return p.id as string;
}

export const MoneyAccountSchema = z.object({ name: z.string().trim().min(1).max(120), moneyKind: z.enum(['bank', 'cash', 'wallet', 'card']) });
export async function createMoneyAccount(tx: Tx, ctx: Ctx, input: z.input<typeof MoneyAccountSchema>) {
  const d = MoneyAccountSchema.parse(input);
  const [{ code }] = await tx`select coalesce(max(code::int), 1029) + 1 as code from profit.accounts where brand_id = ${ctx.brandId} and report_group = 'money' and code::int between 1000 and 1099` as unknown as [{ code: number }];
  if (Number(code) > 1099) throw new Error('Too many money accounts');
  const [a] = await tx`insert into profit.accounts (brand_id, code, name, type, report_group, money_kind) values (${ctx.brandId}, ${String(code)}, ${d.name}, 'asset', 'money', ${d.moneyKind}) returning id`;
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: 'profit.account.created', entityType: 'account', entityId: a!.id, details: { name: d.name } });
  return a!.id as string;
}

// ---------------------------------------------------------------------------
// Corrections and period close
// ---------------------------------------------------------------------------
/**
 * Voids a transaction by posting reversals of its journal entries (never deleting them). The reversal is dated on
 * the original date when that period is still open, otherwise on `today`.
 */
export async function voidTransaction(tx: Tx, ctx: Ctx, id: string, reason: string, today: string) {
  if (!reason.trim()) throw new Error('Give a reason for the correction');
  const [t] = await tx`select id, number, kind, status, txn_date from profit.transactions where id = ${id} and brand_id = ${ctx.brandId} for update`;
  if (!t) throw new Error('Not found');
  if (t.status === 'void') throw new Error('Already voided');
  const [applied] = await tx`select count(*)::int as n from profit.allocations a join profit.transactions p on p.id = a.payment_id where a.document_id = ${id} and p.status <> 'void'`;
  if (applied!.n > 0) throw new Error('Payments or returns are applied to this transaction. Void those first.');
  const [ret] = await tx`select count(*)::int as n from profit.transactions where related_transaction_id = ${id} and status <> 'void'`;
  if (ret!.n > 0) throw new Error('This sale has returns recorded against it. Void those first.');
  const { lockedThrough } = await settings(tx, ctx.brandId);
  const orig = isoDate(t.txn_date);
  const when = lockedThrough && orig <= lockedThrough ? today : orig;
  if (t.status === 'posted') {
    const entries = await tx`select id from profit.journal_entries where transaction_id = ${id} and reverses_entry_id is null and reversed_by_entry_id is null`;
    for (const e of entries) await reverseEntry(tx, ctx.brandId, e.id, when, reason.slice(0, 200), ctx.userId);
  }
  await tx`delete from profit.allocations where payment_id = ${id}`;
  await tx`update profit.transactions set status = 'void', voided_at = now(), void_reason = ${reason.slice(0, 300)} where id = ${id}`;
  await finish(tx, ctx, { id, number: t.number }, 'transaction.voided', { reason, reversalDate: when });
}

export async function closeBooks(tx: Tx, ctx: Ctx, through: string | null, reason: string) {
  const d = through === null ? null : date.parse(through);
  const [prev] = await tx`select books_locked_through from profit.brand_settings where brand_id = ${ctx.brandId}`;
  await tx`update profit.brand_settings set books_locked_through = ${d} where brand_id = ${ctx.brandId}`;
  await audit(tx, { brandId: ctx.brandId, actorUserId: ctx.userId, action: d && (!prev?.books_locked_through || d > isoDate(prev.books_locked_through)) ? 'profit.period.closed' : 'profit.period.reopened',
    details: { from: prev?.books_locked_through ? isoDate(prev.books_locked_through) : null, to: d, reason } });
}

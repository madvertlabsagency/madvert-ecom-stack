/**
 * Posting templates: how each everyday business event becomes a balanced double-entry journal.
 * Pure functions (no database) so every rule is unit-tested with known numbers. Accounts are referenced by their
 * stable system key or by id (money accounts and category accounts). See docs/profit/ACCOUNTING_POLICIES.md.
 */
import { assertMinor } from './money';

export type AccountRef = { key: string } | { id: string };
export interface JLine {
  account: AccountRef;
  debit: number;
  credit: number;
  partyId?: string | null;
  productId?: string | null;
  categoryId?: string | null;
  memo?: string | null;
  originalCurrency?: string | null;
  originalAmount?: number | null;
}

const K = (key: string): AccountRef => ({ key });
const I = (id: string): AccountRef => ({ id });
const dr = (account: AccountRef, amount: number, extra: Partial<JLine> = {}): JLine => ({ account, debit: amount, credit: 0, ...extra });
const cr = (account: AccountRef, amount: number, extra: Partial<JLine> = {}): JLine => ({ account, debit: 0, credit: amount, ...extra });

function nonNeg(n: number, what: string) {
  assertMinor(n, what);
  if (n < 0) throw new Error(`${what} cannot be negative`);
  return n;
}

/** Drops zero lines, checks balance. Throws when the result is not a valid entry. */
export function finalize(lines: JLine[]): JLine[] {
  const out = lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  for (const l of out) {
    nonNeg(l.debit, 'debit'); nonNeg(l.credit, 'credit');
    if (l.debit > 0 && l.credit > 0) throw new Error('A line cannot be both debit and credit');
  }
  const d = out.reduce((s, l) => s + l.debit, 0), c = out.reduce((s, l) => s + l.credit, 0);
  if (out.length < 2) throw new Error('Nothing to record: every amount is zero');
  if (d !== c) throw new Error(`Entry does not balance (debits ${d}, credits ${c})`);
  return out;
}

// ---------------------------------------------------------------------------
export interface SaleLineIn { productId: string | null; description?: string; quantity: string; grossMinor: number; discountMinor: number; taxMinor: number; costMinor: number | null; physical?: boolean }
export interface SaleIn { lines: SaleLineIn[]; shippingMinor: number; paidNowMinor: number; moneyAccountId: string | null; customerId: string | null }
export interface SaleTotals { gross: number; discount: number; net: number; tax: number; shipping: number; total: number; cost: number; costMissing: boolean }

export function saleTotals(s: SaleIn): SaleTotals {
  let gross = 0, discount = 0, tax = 0, cost = 0, costMissing = false;
  for (const l of s.lines) {
    gross += nonNeg(l.grossMinor, 'price'); discount += nonNeg(l.discountMinor, 'discount'); tax += nonNeg(l.taxMinor, 'tax');
    if (l.discountMinor > l.grossMinor) throw new Error('Discount cannot exceed the line amount');
    if (l.costMinor === null) costMissing = true; else cost += nonNeg(l.costMinor, 'cost');
  }
  const shipping = nonNeg(s.shippingMinor, 'shipping');
  const net = gross - discount;
  return { gross, discount, net, tax, shipping, total: net + shipping + tax, cost, costMissing };
}

/**
 * Sale (recognized on the sale date):
 *   Dr Money (paid now) + Dr Receivable (rest)  = total incl. shipping and tax
 *   Cr Product sales (gross)  Dr Discounts  Cr Shipping income  Cr Sales tax collected (never revenue)
 *   Dr Product costs / Cr Inventory at the cost snapshot for each line that has a cost. Missing cost: no cost line,
 *   and the sale is marked provisional.
 */
export function saleLines(s: SaleIn): JLine[] {
  const t = saleTotals(s);
  const paid = nonNeg(s.paidNowMinor, 'amount received');
  if (paid > t.total) throw new Error('Amount received is more than the sale total');
  if (paid > 0 && !s.moneyAccountId) throw new Error('Choose the account the money was received into');
  if (paid < t.total && !s.customerId && t.total - paid > 0) {
    // Unpaid sales are owed by someone; anonymous walk-in sales must be fully paid.
    throw new Error('An unpaid or partly paid sale needs a customer');
  }
  const out: JLine[] = [];
  if (paid) out.push(dr(I(s.moneyAccountId!), paid, { memo: 'Received at sale' }));
  if (t.total - paid) out.push(dr(K('ar'), t.total - paid, { partyId: s.customerId }));
  for (const l of s.lines) {
    out.push(cr(K('sales'), l.grossMinor, { productId: l.productId, memo: l.description ?? null }));
    if (l.discountMinor) out.push(dr(K('discounts'), l.discountMinor, { productId: l.productId }));
    if (l.costMinor) {
      out.push(dr(K('cogs'), l.costMinor, { productId: l.productId }));
      out.push(cr(K('inventory'), l.costMinor, { productId: l.productId }));
    }
  }
  if (t.shipping) out.push(cr(K('shipping_income'), t.shipping));
  if (t.tax) out.push(cr(K('output_tax'), t.tax));
  return finalize(out);
}

// ---------------------------------------------------------------------------
export interface BillLineIn { accountId: string; categoryId: string | null; amountMinor: number; taxMinor: number; taxRecoverable: boolean; productId?: string | null; description?: string | null }
export interface BillIn { lines: BillLineIn[]; paidNowMinor: number; moneyAccountId: string | null; vendorId: string | null; originalCurrency?: string | null; originalTotal?: number | null }

export function billTotal(b: BillIn) {
  return b.lines.reduce((s, l) => s + nonNeg(l.amountMinor, 'amount') + nonNeg(l.taxMinor, 'tax'), 0);
}

/**
 * Expense, inventory purchase or asset purchase (the category decides the debit account):
 *   Dr Expense / Inventory / Equipment (amount, plus tax when it can't be recovered)
 *   Dr Recoverable input tax (recoverable tax only; never expensed)
 *   Cr Money (paid now)  Cr Money we owe suppliers (rest, tagged with the vendor)
 * Paying it later is a supplier payment, which reduces the payable: the cost is never counted twice.
 */
export function billLines(b: BillIn): JLine[] {
  const total = billTotal(b);
  const paid = nonNeg(b.paidNowMinor, 'amount paid');
  if (paid > total) throw new Error('Amount paid is more than the total');
  if (paid > 0 && !b.moneyAccountId) throw new Error('Choose the account the money was paid from');
  if (paid < total && !b.vendorId) throw new Error('An unpaid or partly paid bill needs a vendor');
  const out: JLine[] = [];
  for (const l of b.lines) {
    const base = l.amountMinor + (l.taxRecoverable ? 0 : l.taxMinor);
    out.push(dr(I(l.accountId), base, { categoryId: l.categoryId, productId: l.productId ?? null, partyId: b.vendorId, memo: l.description ?? null }));
    if (l.taxRecoverable && l.taxMinor) out.push(dr(K('input_tax'), l.taxMinor, { partyId: b.vendorId }));
  }
  const fx = b.originalCurrency ? { originalCurrency: b.originalCurrency, originalAmount: b.originalTotal ?? null } : {};
  if (paid) out.push(cr(I(b.moneyAccountId!), paid, { partyId: b.vendorId, ...fx }));
  if (total - paid) out.push(cr(K('ap'), total - paid, { partyId: b.vendorId, ...fx }));
  return finalize(out);
}

// ---------------------------------------------------------------------------
export interface AllocationIn { documentId: string; amountMinor: number; clearsMinor?: number }
export interface SupplierPaymentIn { vendorId: string; moneyAccountId: string; amountMinor: number; feeMinor: number; allocations: AllocationIn[] }

/**
 * Supplier payment: Dr Money we owe suppliers (bills cleared) / Cr Money. Any amount beyond the selected bills is a
 * supplier advance (an asset), not an expense. When a foreign-currency bill is settled in full for a different
 * reporting-currency amount, the difference is a currency gain or loss. Bank fee: Dr Bank charges / Cr Money.
 */
export function supplierPaymentLines(p: SupplierPaymentIn): JLine[] {
  const amount = nonNeg(p.amountMinor, 'amount');
  if (amount === 0) throw new Error('Payment amount must be greater than zero');
  const applied = p.allocations.reduce((s, a) => s + nonNeg(a.amountMinor, 'allocation'), 0);
  if (applied > amount) throw new Error('Allocated more than the payment amount');
  const cleared = p.allocations.reduce((s, a) => s + nonNeg(a.clearsMinor ?? a.amountMinor, 'cleared'), 0);
  const out: JLine[] = [];
  if (cleared) out.push(dr(K('ap'), cleared, { partyId: p.vendorId }));
  if (applied > cleared) out.push(dr(K('fx'), applied - cleared, { partyId: p.vendorId, memo: 'Currency loss on settlement' }));
  if (cleared > applied) out.push(cr(K('fx'), cleared - applied, { partyId: p.vendorId, memo: 'Currency gain on settlement' }));
  if (amount - applied) out.push(dr(K('supplier_advance'), amount - applied, { partyId: p.vendorId }));
  out.push(cr(I(p.moneyAccountId), amount, { partyId: p.vendorId }));
  if (nonNeg(p.feeMinor, 'fee')) { out.push(dr(K('financial_charges'), p.feeMinor, { memo: 'Payment fee' })); out.push(cr(I(p.moneyAccountId), p.feeMinor, { memo: 'Payment fee' })); }
  return finalize(out);
}

export interface CustomerPaymentIn { customerId: string; moneyAccountId: string; amountMinor: number; allocations: AllocationIn[] }
/** Money received for earlier sales: Dr Money / Cr Receivable. Never new revenue. Excess is a customer advance (liability). */
export function customerPaymentLines(p: CustomerPaymentIn): JLine[] {
  const amount = nonNeg(p.amountMinor, 'amount');
  if (amount === 0) throw new Error('Amount must be greater than zero');
  const applied = p.allocations.reduce((s, a) => s + nonNeg(a.amountMinor, 'allocation'), 0);
  if (applied > amount) throw new Error('Allocated more than the amount received');
  return finalize([
    dr(I(p.moneyAccountId), amount, { partyId: p.customerId }),
    cr(K('ar'), applied, { partyId: p.customerId }),
    cr(K('customer_advance'), amount - applied, { partyId: p.customerId }),
  ]);
}

// ---------------------------------------------------------------------------
export const capitalLines = (moneyAccountId: string, amount: number) => finalize([dr(I(moneyAccountId), nonNeg(amount, 'amount')), cr(K('owner_capital'), amount)]);
export const withdrawalLines = (moneyAccountId: string, amount: number) => finalize([dr(K('owner_drawings'), nonNeg(amount, 'amount')), cr(I(moneyAccountId), amount)]);
export function transferLines(fromId: string, toId: string, amount: number, fee: number): JLine[] {
  if (fromId === toId) throw new Error('Choose two different accounts');
  return finalize([dr(I(toId), nonNeg(amount, 'amount')), cr(I(fromId), amount), dr(K('financial_charges'), nonNeg(fee, 'fee'), { memo: 'Transfer fee' }), cr(I(fromId), fee, { memo: 'Transfer fee' })]);
}

export type OpeningIn =
  | { kind: 'money'; accountId: string; amountMinor: number }            // negative = overdrawn
  | { kind: 'inventory'; amountMinor: number }
  | { kind: 'payable'; vendorId: string; amountMinor: number }
  | { kind: 'receivable'; customerId: string; amountMinor: number }
  | { kind: 'asset'; amountMinor: number };

/** Opening balances are posted against "Opening balances" equity so the books start balanced. */
export function openingLines(o: OpeningIn): JLine[] {
  assertMinor(o.amountMinor);
  const a = Math.abs(o.amountMinor);
  switch (o.kind) {
    case 'money': return finalize(o.amountMinor >= 0 ? [dr(I(o.accountId), a), cr(K('opening_equity'), a)] : [dr(K('opening_equity'), a), cr(I(o.accountId), a)]);
    case 'inventory': return finalize([dr(K('inventory'), nonNeg(o.amountMinor, 'inventory')), cr(K('opening_equity'), o.amountMinor)]);
    case 'asset': return finalize([dr(K('equipment'), nonNeg(o.amountMinor, 'asset value')), cr(K('opening_equity'), o.amountMinor)]);
    case 'payable': return finalize([dr(K('opening_equity'), nonNeg(o.amountMinor, 'amount')), cr(K('ap'), o.amountMinor, { partyId: o.vendorId })]);
    case 'receivable': return finalize([dr(K('ar'), nonNeg(o.amountMinor, 'amount'), { partyId: o.customerId }), cr(K('opening_equity'), o.amountMinor)]);
  }
}

// ---------------------------------------------------------------------------
export interface ReturnLineIn { productId: string | null; quantity: string; refundMinor: number; taxRefundMinor: number; costMinor: number | null; condition: 'resalable' | 'damaged' | 'expired' | 'lost' }
export interface ReturnIn { lines: ReturnLineIn[]; shippingRefundMinor: number; settlement: 'refund' | 'reduce_receivable' | 'none'; moneyAccountId: string | null; customerId: string | null }

/**
 * Return, refund or return-to-origin of an earlier sale:
 *   Dr Returns and refunds (contra-revenue, so revenue is never double counted) + Dr Sales tax collected (tax refunded)
 *   Cr Money (refund paid) or Cr Receivable (sale was unpaid: COD that came back)
 *   Product cost of the returned quantity leaves Product costs:
 *     resalable -> back to Inventory; damaged / expired / lost -> Returns, damage and write-offs.
 * Return shipping charged by the courier is a separate courier expense (category "Return-to-origin charges").
 */
export function returnLines(r: ReturnIn): JLine[] {
  const refund = r.lines.reduce((s, l) => s + nonNeg(l.refundMinor, 'refund'), 0) + nonNeg(r.shippingRefundMinor, 'shipping refund');
  const taxRefund = r.lines.reduce((s, l) => s + nonNeg(l.taxRefundMinor, 'tax refund'), 0);
  const settle = refund + taxRefund;
  if (settle > 0 && r.settlement === 'none') throw new Error('Choose how the refund is settled');
  if (r.settlement === 'refund' && settle > 0 && !r.moneyAccountId) throw new Error('Choose the account the refund was paid from');
  if (r.settlement === 'reduce_receivable' && !r.customerId) throw new Error('This sale has no customer receivable to reduce');
  const out: JLine[] = [dr(K('sales_returns'), refund), dr(K('output_tax'), taxRefund)];
  if (settle) out.push(r.settlement === 'refund' ? cr(I(r.moneyAccountId!), settle, { partyId: r.customerId }) : cr(K('ar'), settle, { partyId: r.customerId }));
  for (const l of r.lines) {
    if (!l.costMinor) continue;
    out.push(dr(K(l.condition === 'resalable' ? 'inventory' : 'write_offs'), l.costMinor, { productId: l.productId, memo: `Returned (${l.condition})` }));
    out.push(cr(K('cogs'), l.costMinor, { productId: l.productId }));
  }
  return finalize(out);
}

/** Damaged, expired or lost stock (not linked to a sale): Dr Returns, damage and write-offs / Cr Inventory at cost. */
export function stockLossLines(items: { productId: string; costMinor: number }[]): JLine[] {
  const out: JLine[] = [];
  for (const i of items) { out.push(dr(K('write_offs'), nonNeg(i.costMinor, 'cost'), { productId: i.productId })); out.push(cr(K('inventory'), i.costMinor, { productId: i.productId })); }
  return finalize(out);
}

/** Write-off: Dr Write-offs / Cr Inventory. Capitalise: Dr Inventory / Cr the expense account the cost was booked in. */
export function inventoryAdjustmentLines(a: { adjustment: 'write_off' | 'capitalise'; amountMinor: number; counterAccountId: string | null; productId?: string | null; categoryId?: string | null }): JLine[] {
  const amt = nonNeg(a.amountMinor, 'amount');
  const extra = { productId: a.productId ?? null, categoryId: a.categoryId ?? null };
  if (a.adjustment === 'write_off') return finalize([dr(K('write_offs'), amt, extra), cr(K('inventory'), amt, extra)]);
  if (!a.counterAccountId) throw new Error('Capitalising needs the expense account the cost was recorded in');
  return finalize([dr(K('inventory'), amt, extra), cr({ id: a.counterAccountId }, amt, extra)]);
}

/** A reversal is the mirror image of the original entry. */
export const reverseLines = (lines: JLine[]): JLine[] => finalize(lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })));

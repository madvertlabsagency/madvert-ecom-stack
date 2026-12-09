import { describe, expect, it } from 'vitest';
import {
  billLines, customerPaymentLines, finalize, openingLines, returnLines, reverseLines, saleLines, saleTotals, supplierPaymentLines, transferLines,
  type JLine,
} from '@/modules/profit/templates';

const key = (l: JLine) => ('key' in l.account ? l.account.key : `id:${l.account.id}`);
const net = (lines: JLine[], k: string) => lines.filter((l) => key(l) === k).reduce((s, l) => s + l.debit - l.credit, 0);
const balanced = (lines: JLine[]) => expect(lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);

describe('posting templates', () => {
  it('sale: tax is a liability, discount is contra-revenue, cost moves from inventory to product costs', () => {
    const s = { lines: [{ productId: 'p', quantity: '10', grossMinor: 30_000_00, discountMinor: 1_000_00, taxMinor: 500_00, costMinor: 14_000_00 }], shippingMinor: 2_000_00, paidNowMinor: 10_000_00, moneyAccountId: 'bank', customerId: 'c' };
    const l = saleLines(s);
    balanced(l);
    expect(saleTotals(s)).toMatchObject({ gross: 30_000_00, net: 29_000_00, total: 31_500_00, costMissing: false });
    expect(net(l, 'id:bank')).toBe(10_000_00);
    expect(net(l, 'ar')).toBe(21_500_00);
    expect(net(l, 'sales')).toBe(-30_000_00);
    expect(net(l, 'discounts')).toBe(1_000_00);
    expect(net(l, 'output_tax')).toBe(-500_00);
    expect(net(l, 'shipping_income')).toBe(-2_000_00);
    expect(net(l, 'cogs')).toBe(14_000_00);
    expect(net(l, 'inventory')).toBe(-14_000_00);
  });
  it('sale with a missing cost posts no cost line (provisional), never a zero cost', () => {
    const s = { lines: [{ productId: 'p', quantity: '1', grossMinor: 100, discountMinor: 0, taxMinor: 0, costMinor: null }], shippingMinor: 0, paidNowMinor: 100, moneyAccountId: 'cash', customerId: null };
    expect(saleTotals(s).costMissing).toBe(true);
    expect(saleLines(s).some((x) => key(x) === 'cogs')).toBe(false);
  });
  it('unpaid sales need a customer; over-payment is rejected', () => {
    const base = { lines: [{ productId: null, quantity: '1', grossMinor: 100, discountMinor: 0, taxMinor: 0, costMinor: 0 }], shippingMinor: 0, moneyAccountId: 'cash' };
    expect(() => saleLines({ ...base, paidNowMinor: 0, customerId: null })).toThrow(/needs a customer/);
    expect(() => saleLines({ ...base, paidNowMinor: 200, customerId: 'c' })).toThrow(/more than the sale total/);
  });
  it('bill: recoverable tax is an asset, not an expense; unpaid amount is a payable to the vendor', () => {
    const l = billLines({ lines: [{ accountId: 'ads', categoryId: 'meta', amountMinor: 10_000, taxMinor: 1_600, taxRecoverable: true }], paidNowMinor: 0, moneyAccountId: null, vendorId: 'meta' });
    balanced(l);
    expect(net(l, 'id:ads')).toBe(10_000);
    expect(net(l, 'input_tax')).toBe(1_600);
    expect(net(l, 'ap')).toBe(-11_600);
    const nr = billLines({ lines: [{ accountId: 'ads', categoryId: 'meta', amountMinor: 10_000, taxMinor: 1_600, taxRecoverable: false }], paidNowMinor: 11_600, moneyAccountId: 'bank', vendorId: null });
    expect(net(nr, 'id:ads')).toBe(11_600);
    expect(net(nr, 'id:bank')).toBe(-11_600);
  });
  it('advertising expense then its payment: expense counted once', () => {
    const bill = billLines({ lines: [{ accountId: 'ads', categoryId: null, amountMinor: 15_000, taxMinor: 0, taxRecoverable: false }], paidNowMinor: 0, moneyAccountId: null, vendorId: 'meta' });
    const pay = supplierPaymentLines({ vendorId: 'meta', moneyAccountId: 'bank', amountMinor: 15_000, feeMinor: 0, allocations: [{ documentId: 'b', amountMinor: 15_000 }] });
    const all = [...bill, ...pay];
    expect(net(all, 'id:ads')).toBe(15_000);
    expect(net(all, 'ap')).toBe(0);
    expect(net(all, 'id:bank')).toBe(-15_000);
  });
  it('supplier payment: excess becomes an advance; foreign settlement difference is a currency loss', () => {
    const l = supplierPaymentLines({ vendorId: 'v', moneyAccountId: 'bank', amountMinor: 50_000, feeMinor: 100, allocations: [{ documentId: 'b', amountMinor: 30_000 }] });
    balanced(l);
    expect(net(l, 'ap')).toBe(30_000);
    expect(net(l, 'supplier_advance')).toBe(20_000);
    expect(net(l, 'financial_charges')).toBe(100);
    expect(net(l, 'id:bank')).toBe(-50_100);
    const fx = supplierPaymentLines({ vendorId: 'v', moneyAccountId: 'bank', amountMinor: 28_500, feeMinor: 0, allocations: [{ documentId: 'b', amountMinor: 28_500, clearsMinor: 28_000 }] });
    expect(net(fx, 'ap')).toBe(28_000);
    expect(net(fx, 'fx')).toBe(500);
  });
  it('customer payment never creates revenue', () => {
    const l = customerPaymentLines({ customerId: 'c', moneyAccountId: 'bank', amountMinor: 1000, allocations: [{ documentId: 's', amountMinor: 800 }] });
    expect(l.some((x) => ['sales', 'shipping_income', 'other_income'].includes(key(x)))).toBe(false);
    expect(net(l, 'ar')).toBe(-800);
    expect(net(l, 'customer_advance')).toBe(-200);
  });
  it('returns: resalable goes back to inventory, damaged is a write-off; revenue reduced through contra account', () => {
    const l = returnLines({ lines: [
      { productId: 'p', quantity: '1', refundMinor: 2_900, taxRefundMinor: 0, costMinor: 1_400, condition: 'resalable' },
      { productId: 'p', quantity: '1', refundMinor: 2_900, taxRefundMinor: 0, costMinor: 1_400, condition: 'damaged' },
    ], shippingRefundMinor: 0, settlement: 'reduce_receivable', moneyAccountId: null, customerId: 'c' });
    balanced(l);
    expect(net(l, 'sales_returns')).toBe(5_800);
    expect(net(l, 'ar')).toBe(-5_800);
    expect(net(l, 'inventory')).toBe(1_400);
    expect(net(l, 'write_offs')).toBe(1_400);
    expect(net(l, 'cogs')).toBe(-2_800);
  });
  it('opening balances, transfers and reversals balance', () => {
    balanced(openingLines({ kind: 'money', accountId: 'bank', amountMinor: -5_000 }));
    expect(() => transferLines('a', 'a', 1, 0)).toThrow(/different/);
    const t = transferLines('bank', 'cash', 10_000, 50);
    expect(net(t, 'id:bank')).toBe(-10_050);
    const r = reverseLines(t);
    expect(net([...t, ...r], 'id:bank')).toBe(0);
  });
  it('rejects unbalanced or empty entries', () => {
    expect(() => finalize([{ account: { key: 'a' }, debit: 1, credit: 0 }, { account: { key: 'b' }, debit: 0, credit: 2 }])).toThrow(/does not balance/);
    expect(() => finalize([{ account: { key: 'a' }, debit: 0, credit: 0 }])).toThrow(/Nothing to record/);
    expect(() => finalize([{ account: { key: 'a' }, debit: 1.5, credit: 0 }, { account: { key: 'b' }, debit: 0, credit: 1.5 }])).toThrow(/whole number/);
  });
});

describe('inventoryAdjustmentLines', () => {
  it('balances a write-off and a capitalisation, and needs a counter account to capitalise', async () => {
    const { inventoryAdjustmentLines } = await import('@/modules/profit/templates');
    const w = inventoryAdjustmentLines({ adjustment: 'write_off', amountMinor: 250_000, counterAccountId: null });
    expect(w.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
    expect(w.find((l) => l.debit)!.account).toEqual({ key: 'write_offs' });
    const c = inventoryAdjustmentLines({ adjustment: 'capitalise', amountMinor: 800_000, counterAccountId: '00000000-0000-4000-8000-000000000001' });
    expect(c.find((l) => l.debit)!.account).toEqual({ key: 'inventory' });
    expect(() => inventoryAdjustmentLines({ adjustment: 'capitalise', amountMinor: 1, counterAccountId: null })).toThrow();
  });
});

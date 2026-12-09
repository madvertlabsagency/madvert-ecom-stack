/**
 * Report documents: one structured model per report, rendered identically on screen, in PDF, Excel and CSV, so a
 * download can never disagree with what the founder saw. Built only from reports.ts and queries.ts.
 */
import type { Tx } from '@/core/db';
import { formatBp } from './money';
import { balanceSheet, cashFlow, productProfitability, profitAndLoss, trialBalance, vendorBalances, vendorStatement } from './reports';
import { transactions } from './queries';

export type ColKind = 'text' | 'money' | 'number' | 'pct';
export interface Col { label: string; kind: ColKind }
export interface Row { cells: (string | number | null)[]; style?: 'heading' | 'subtotal' | 'total'; indent?: number }
export interface ReportDoc {
  key: string; title: string; brand: string; periodLabel: string; currency: string; generatedAt: string;
  status: string;            // "Provisional" | "Unreconciled" | "Balanced" ...
  columns: Col[]; rows: Row[];
  summary: { label: string; value: number | string; kind: ColKind }[];
  notes: string[];
}

export const REPORTS = {
  pnl: 'Profit and Loss Statement', balance: 'Balance Sheet', cash: 'Cash Flow Statement', trial: 'Trial Balance (for accountant review)',
  sales: 'Sales Report', expenses: 'Expense Report', products: 'Product Profitability Report', payables: 'Accounts Payable Report',
} as const;
export type ReportKey = keyof typeof REPORTS | 'vendor-statement';

interface Args { brandId: string; brandName: string; currency: string; from: string; to: string; timezone: string; vendorId?: string }

const money = (label: string, value: number, style?: Row['style'], indent = 0): Row => ({ cells: [label, value], style, indent });

export async function buildReport(tx: Tx, key: ReportKey, a: Args): Promise<ReportDoc> {
  const base = { key, brand: a.brandName, currency: a.currency, periodLabel: `${a.from} to ${a.to}`,
    generatedAt: new Date().toLocaleString('en-GB', { timeZone: a.timezone, dateStyle: 'medium', timeStyle: 'short' }) + ` (${a.timezone})` };
  const two: Col[] = [{ label: 'Line', kind: 'text' }, { label: `Amount (${a.currency})`, kind: 'money' }];

  if (key === 'pnl') {
    const p = await profitAndLoss(tx, a.brandId, a.from, a.to);
    const rows: Row[] = [
      { cells: ['Revenue', null], style: 'heading' }, ...p.revenue.map((l) => money(l.name, l.amount, undefined, 1)),
      ...p.contraRevenue.map((l) => money(`Less: ${l.name}`, -l.amount, undefined, 1)), money('Net sales', p.netSales, 'subtotal'),
      money('Product costs (cost of goods sold)', -p.cogs, undefined, 1), money('Gross profit', p.grossProfit, 'subtotal'),
      { cells: ['Variable costs', null], style: 'heading' }, ...p.variableCosts.map((l) => money(l.name, -l.amount, undefined, 1)), money('Contribution profit', p.contributionProfit, 'subtotal'),
      { cells: ['Operating expenses', null], style: 'heading' }, ...p.operatingExpenses.map((l) => money(l.name, -l.amount, undefined, 1)), money('Operating profit', p.operatingProfit, 'subtotal'),
      money('Other income', p.otherIncome, undefined, 1), money('Profit before tax', p.profitBeforeTax, 'subtotal'), money('Income tax recorded', -p.incomeTax, undefined, 1),
      money('Net profit', p.netProfit, 'total'),
    ];
    return { ...base, title: REPORTS.pnl, status: p.completeness.status === 'provisional' ? 'Provisional' : 'Unreconciled', columns: two, rows,
      summary: [{ label: 'Net sales', value: p.netSales, kind: 'money' }, { label: 'Gross margin', value: formatBp(p.grossMarginBp), kind: 'text' },
        { label: 'Contribution margin', value: formatBp(p.contributionMarginBp), kind: 'text' }, { label: 'Net profit', value: p.netProfit, kind: 'money' }],
      notes: [...p.completeness.reasons, 'Revenue is recognized on the sale date. Sales tax collected is excluded from revenue. Recoverable input tax is not expensed.',
        'Inventory purchases are expensed only as product costs when goods are sold. Management report: not reviewed by a qualified accountant.'] };
  }

  if (key === 'balance') {
    const b = await balanceSheet(tx, a.brandId, a.to);
    const G: Record<string, string> = { money: 'Bank, cash and wallets', receivable: 'Money owed to us', inventory: 'Inventory', other_current_asset: 'Advances and recoverable tax', fixed_asset: 'Equipment and other assets',
      payable: 'Money we owe suppliers', tax_liability: 'Taxes collected, not yet paid', other_liability: 'Customer advances and other', loan: 'Loans' };
    const rows: Row[] = [{ cells: ['Assets', null], style: 'heading' }];
    for (const g of b.assets) { rows.push({ cells: [G[g.group] ?? g.group, null], indent: 1, style: 'heading' }); g.lines.forEach((l) => rows.push(money(l.name, l.amount, undefined, 2))); }
    rows.push(money('Total assets', b.totalAssets, 'total'), { cells: ['Liabilities', null], style: 'heading' });
    for (const g of b.liabilities) { rows.push({ cells: [G[g.group] ?? g.group, null], indent: 1, style: 'heading' }); g.lines.forEach((l) => rows.push(money(l.name, l.amount, undefined, 2))); }
    rows.push(money('Total liabilities', b.totalLiabilities, 'subtotal'), { cells: ['Equity', null], style: 'heading' });
    b.equity.forEach((l) => rows.push(money(l.name, l.amount, undefined, 1)));
    rows.push(money('Profit to date (not yet closed to retained earnings)', b.profitToDate, undefined, 1), money('Total equity', b.totalEquity, 'subtotal'),
      money('Total liabilities and equity', b.totalLiabilities + b.totalEquity, 'total'));
    return { ...base, title: REPORTS.balance, periodLabel: `As of ${a.to}`, status: b.balanced ? 'Balanced (unreconciled)' : `OUT OF BALANCE by ${b.difference}`, columns: two, rows,
      summary: [{ label: 'Total assets', value: b.totalAssets, kind: 'money' }, { label: 'Total liabilities', value: b.totalLiabilities, kind: 'money' }, { label: 'Total equity', value: b.totalEquity, kind: 'money' }],
      notes: ['Assets = Liabilities + Equity is checked on every report.', 'Owner withdrawals reduce equity; they are not expenses.', 'Bank balances are as recorded, not yet reconciled to bank statements.'] };
  }

  if (key === 'cash') {
    const c = await cashFlow(tx, a.brandId, a.from, a.to);
    const S: [keyof typeof c.sections, string][] = [['operating', 'Operating activities'], ['investing', 'Investing activities (equipment)'], ['financing', 'Financing activities (owners, loans)'], ['opening', 'Opening balances brought in']];
    const rows: Row[] = [money('Cash at the start of the period', c.opening, 'subtotal')];
    for (const [k, l] of S) {
      const s = c.sections[k]; if (!s.inflow && !s.outflow) continue;
      rows.push({ cells: [l, null], style: 'heading' }, money('Cash in', s.inflow, undefined, 1), money('Cash out', -s.outflow, undefined, 1), money(`Net ${l.toLowerCase()}`, s.inflow - s.outflow, 'subtotal'));
    }
    rows.push(money('Net change in cash', c.net, 'subtotal'), money('Cash at the end of the period', c.closing, 'total'));
    return { ...base, title: REPORTS.cash, status: c.reconciles ? 'Reconciles to balances (unreconciled to bank)' : 'Does not reconcile', columns: two, rows,
      summary: [{ label: 'Opening cash', value: c.opening, kind: 'money' }, { label: 'Net change', value: c.net, kind: 'money' }, { label: 'Closing cash', value: c.closing, kind: 'money' }],
      notes: ['Direct method from bank, cash and wallet movements. Transfers between your own accounts are excluded.', 'Cash collected is separate from revenue: credit sales appear here only when paid.'] };
  }

  if (key === 'trial') {
    const t = await trialBalance(tx, a.brandId, a.to);
    return { ...base, title: REPORTS.trial, periodLabel: `As of ${a.to}`, status: t.balanced ? 'Balanced' : 'NOT BALANCED',
      columns: [{ label: 'Code', kind: 'text' }, { label: 'Account', kind: 'text' }, { label: 'Debit', kind: 'money' }, { label: 'Credit', kind: 'money' }],
      rows: [...t.lines.map((l) => ({ cells: [l.code, l.name, l.debit || null, l.credit || null] })), { cells: ['', 'Totals', t.debit, t.credit], style: 'total' as const }],
      summary: [{ label: 'Total debits', value: t.debit, kind: 'money' }, { label: 'Total credits', value: t.credit, kind: 'money' }], notes: ['Cumulative balances from all posted journal entries.'] };
  }

  if (key === 'sales' || key === 'expenses') {
    const kinds = key === 'sales' ? ['sale'] : ['expense', 'purchase', 'asset_purchase'];
    const rows = (await transactions(tx, a.brandId, { kinds, from: a.from, to: a.to, limit: 10000 })).filter((r) => r.status === 'posted').reverse();
    const total = rows.reduce((s, r) => s + r.total, 0), tax = rows.reduce((s, r) => s + r.tax, 0), unpaid = rows.reduce((s, r) => s + r.outstanding, 0);
    return { ...base, title: REPORTS[key], status: 'Posted transactions',
      columns: [{ label: 'Date', kind: 'text' }, { label: 'No.', kind: 'text' }, { label: key === 'sales' ? 'Customer' : 'Vendor', kind: 'text' }, { label: key === 'sales' ? 'Channel' : 'Category', kind: 'text' },
        { label: 'Reference', kind: 'text' }, { label: 'Tax', kind: 'money' }, { label: 'Total', kind: 'money' }, { label: 'Unpaid', kind: 'money' }],
      rows: [...rows.map((r) => ({ cells: [r.date, r.number, r.party ?? '', (key === 'sales' ? r.channel : r.category) ?? '', r.reference ?? r.orderRef ?? '', r.tax, r.total, r.outstanding] })),
        { cells: ['', '', '', '', 'Totals', tax, total, unpaid], style: 'total' as const }],
      summary: [{ label: 'Count', value: rows.length, kind: 'number' }, { label: 'Total', value: total, kind: 'money' }, { label: 'Unpaid', value: unpaid, kind: 'money' }],
      notes: key === 'sales' ? ['Totals include shipping charged and sales tax collected.'] : ['Totals include tax. Stock purchases are shown here and expensed as product costs when sold.'] };
  }

  if (key === 'products') {
    const rows = await productProfitability(tx, a.brandId, a.from, a.to);
    return { ...base, title: REPORTS.products, status: rows.some((r) => r.costMissing) ? 'Provisional (costs missing)' : 'Unreconciled',
      columns: [{ label: 'Product', kind: 'text' }, { label: 'Sold', kind: 'number' }, { label: 'Returned', kind: 'number' }, { label: 'Revenue', kind: 'money' }, { label: 'Product cost', kind: 'money' },
        { label: 'Return losses', kind: 'money' }, { label: 'Gross profit', kind: 'money' }, { label: 'Margin', kind: 'text' }],
      rows: rows.map((r) => ({ cells: [`${r.name} (${r.sku})${r.costMissing ? ' *' : ''}`, r.qtySold, r.qtyReturned, r.revenue, r.cost, r.returnLoss, r.grossProfit, formatBp(r.marginBp)] })),
      summary: [{ label: 'Products', value: rows.length, kind: 'number' }, { label: 'Gross profit', value: rows.reduce((s, r) => s + r.grossProfit, 0), kind: 'money' }],
      notes: ['* Some sales of this product have no recorded cost; its profit is overstated until a cost is added.', 'Advertising and courier costs are not allocated to products in this report.'] };
  }

  if (key === 'payables') {
    const v = (await vendorBalances(tx, a.brandId)).filter((x) => x.outstanding || x.advances);
    return { ...base, title: REPORTS.payables, periodLabel: `As of ${a.to}`, status: 'Unreconciled',
      columns: [{ label: 'Vendor', kind: 'text' }, { label: 'Purchased', kind: 'money' }, { label: 'Paid', kind: 'money' }, { label: 'Owed', kind: 'money' }, { label: 'Advance', kind: 'money' }, { label: 'Next due', kind: 'text' }],
      rows: [...v.map((x) => ({ cells: [x.name, x.purchased, x.paid, x.outstanding, x.advances, x.nextDue ?? ''] })), { cells: ['Totals', null, null, v.reduce((s, x) => s + x.outstanding, 0), v.reduce((s, x) => s + x.advances, 0), ''], style: 'total' as const }],
      summary: [{ label: 'Total owed', value: v.reduce((s, x) => s + x.outstanding, 0), kind: 'money' }], notes: [] };
  }

  // vendor statement
  const [p] = await tx`select name from profit.parties where id = ${a.vendorId!} and brand_id = ${a.brandId} and kind = 'vendor'`;
  if (!p) throw new Error('Vendor not found');
  const st = await vendorStatement(tx, a.brandId, a.vendorId!);
  const bal = (await vendorBalances(tx, a.brandId)).find((x) => x.id === a.vendorId)!;
  return { ...base, title: `Supplier statement: ${p.name}`, periodLabel: `All activity to ${a.to}`, status: 'Unreconciled',
    columns: [{ label: 'Date', kind: 'text' }, { label: 'No.', kind: 'text' }, { label: 'Description', kind: 'text' }, { label: 'Billed', kind: 'money' }, { label: 'Paid', kind: 'money' }, { label: 'Balance', kind: 'money' }],
    rows: st.map((r) => ({ cells: [r.date, r.number ?? '', r.description, r.billed || null, r.paid || null, r.balance] })),
    summary: [{ label: 'Purchased', value: bal.purchased, kind: 'money' }, { label: 'Paid', value: bal.paid, kind: 'money' }, { label: 'Owed', value: bal.outstanding, kind: 'money' }, { label: 'Next due', value: bal.nextDue ?? '–', kind: 'text' }],
    notes: ['Balance is what we owe this supplier; a negative balance is an advance held with them.'] };
}

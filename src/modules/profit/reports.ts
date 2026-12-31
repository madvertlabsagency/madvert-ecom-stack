/**
 * Deterministic financial calculations, all derived from the posted journal (one source of truth). No AI, no
 * floating point for amounts. Every formula is documented in docs/profit/FINANCIAL_CALCULATIONS.md, and every total
 * here can be traced to journal lines (see drilldown()).
 */
import type { Tx } from '@/core/db';
import { ratioBp, toMinor } from './money';
import type { AccountType, ReportGroup } from './coa';

export interface AccountRow { id: string; code: string; name: string; type: AccountType; group: ReportGroup; key: string | null; moneyKind: string | null; debit: number; credit: number }

/** Natural balance: debit-normal for assets, expenses, drawings and contra-revenue; credit-normal otherwise. */
export function natural(a: Pick<AccountRow, 'type' | 'group' | 'debit' | 'credit'>): number {
  const debitNormal = a.type === 'asset' || a.type === 'expense' || a.group === 'drawings' || a.group === 'contra_revenue';
  return debitNormal ? a.debit - a.credit : a.credit - a.debit;
}

export async function accountTotals(tx: Tx, brandId: string, range: { from?: string | null; to: string }): Promise<AccountRow[]> {
  const rows = await tx`
    select a.id, a.code, a.name, a.type, a.report_group, a.system_key, a.money_kind,
           coalesce(sum(l.debit_minor), 0) as debit, coalesce(sum(l.credit_minor), 0) as credit
      from profit.accounts a
      left join (profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id
                  and e.entry_date <= ${range.to} and (${range.from ?? null}::date is null or e.entry_date >= ${range.from ?? null}::date))
        on l.account_id = a.id
     where a.brand_id = ${brandId}
     group by a.id order by a.code`;
  return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, type: r.type, group: r.report_group, key: r.system_key, moneyKind: r.money_kind, debit: toMinor(r.debit), credit: toMinor(r.credit) }));
}

const sumBy = (rows: AccountRow[], groups: ReportGroup[]) => rows.filter((r) => groups.includes(r.group)).reduce((s, r) => s + natural(r), 0);
const linesOf = (rows: AccountRow[], groups: ReportGroup[]) => rows.filter((r) => groups.includes(r.group) && (r.debit || r.credit)).map((r) => ({ id: r.id, code: r.code, name: r.name, key: r.key, amount: natural(r) }));

export interface Completeness { status: 'provisional' | 'unreconciled'; reasons: string[]; missingCostSales: number; pendingApprovals: number; missingCosts: string[] }

/** Costs every selling business has. With sales but none of these recorded, profit would look too high. */
const EXPECTED_COSTS: [label: string, keys: string[]][] = [
  ['Courier', ['courier_delivery', 'pickup', 'courier_deductions']], ['Meta Ads', ['meta_ads']], ['Tax on ads', ['advertising_tax']],
  ['Team', ['salaries', 'freelancers']], ['Labor', ['manufacturing_labor']], ['Tools and subscriptions', ['software']],
];

export async function completeness(tx: Tx, brandId: string, from: string, to: string): Promise<Completeness> {
  const [r] = await tx`
    select (select count(*) from profit.transactions where brand_id = ${brandId} and kind in ('sale', 'return') and status = 'posted' and cost_status = 'missing' and txn_date between ${from} and ${to})::int as missing,
           (select count(*) from profit.transactions where brand_id = ${brandId} and status = 'pending_approval' and txn_date between ${from} and ${to})::int as pending,
           (select count(*) from profit.transactions where brand_id = ${brandId} and kind = 'sale' and status = 'posted' and txn_date between ${from} and ${to})::int as sales,
           (select coalesce(array_agg(distinct c.key), '{}') from profit.transactions t join profit.transaction_lines l on l.transaction_id = t.id join profit.categories c on c.id = l.category_id
             where t.brand_id = ${brandId} and t.status = 'posted' and t.txn_date between ${from} and ${to}) as recorded`;
  const missingCosts = r!.sales ? EXPECTED_COSTS.filter(([, keys]) => !keys.some((k) => (r!.recorded as string[]).includes(k))).map(([label]) => label) : [];
  const reasons: string[] = [];
  if (r!.missing) reasons.push(`${r!.missing} sale(s) or return(s) have no product cost, so product costs are understated and profit is overstated.`);
  if (r!.pending) reasons.push(`${r!.pending} transaction(s) are waiting for approval and are not included.`);
  if (missingCosts.length) reasons.push(`Amounts not entered yet for this period: ${missingCosts.join(', ')}. They are missing, not zero, so real profit is lower.`);
  reasons.push('Bank and courier reconciliations are not yet completed for this period.');
  return { status: r!.missing || r!.pending ? 'provisional' : 'unreconciled', reasons, missingCosts, missingCostSales: r!.missing, pendingApprovals: r!.pending };
}

export interface ProfitAndLoss {
  from: string; to: string;
  revenue: ReturnType<typeof linesOf>; contraRevenue: ReturnType<typeof linesOf>;
  grossSales: number; deductions: number; netSales: number;
  cogs: number; grossProfit: number;
  variableCosts: ReturnType<typeof linesOf>; totalVariable: number; contributionProfit: number;
  operatingExpenses: ReturnType<typeof linesOf>; totalOperating: number; operatingProfit: number;
  otherIncome: number; profitBeforeTax: number; incomeTax: number; netProfit: number;
  grossMarginBp: number | null; contributionMarginBp: number | null; operatingMarginBp: number | null; netMarginBp: number | null;
  completeness: Completeness;
}

export async function profitAndLoss(tx: Tx, brandId: string, from: string, to: string): Promise<ProfitAndLoss> {
  const rows = await accountTotals(tx, brandId, { from, to });
  const grossSales = sumBy(rows, ['revenue']);
  const deductions = sumBy(rows, ['contra_revenue']);
  const netSales = grossSales - deductions;
  const cogs = sumBy(rows, ['cogs']);
  const grossProfit = netSales - cogs;
  const totalVariable = sumBy(rows, ['variable_cost']);
  const contributionProfit = grossProfit - totalVariable;
  const totalOperating = sumBy(rows, ['operating_expense']);
  const operatingProfit = contributionProfit - totalOperating;
  const otherIncome = sumBy(rows, ['other_income']);
  const profitBeforeTax = operatingProfit + otherIncome;
  const incomeTax = sumBy(rows, ['income_tax']);
  const netProfit = profitBeforeTax - incomeTax;
  return {
    from, to, revenue: linesOf(rows, ['revenue']), contraRevenue: linesOf(rows, ['contra_revenue']), grossSales, deductions, netSales, cogs, grossProfit,
    variableCosts: linesOf(rows, ['variable_cost']), totalVariable, contributionProfit, operatingExpenses: linesOf(rows, ['operating_expense']), totalOperating,
    operatingProfit, otherIncome, profitBeforeTax, incomeTax, netProfit,
    grossMarginBp: ratioBp(grossProfit, netSales), contributionMarginBp: ratioBp(contributionProfit, netSales),
    operatingMarginBp: ratioBp(operatingProfit, netSales), netMarginBp: ratioBp(netProfit, netSales),
    completeness: await completeness(tx, brandId, from, to),
  };
}

export interface BalanceSheet {
  asOf: string;
  assets: { group: ReportGroup; lines: ReturnType<typeof linesOf>; total: number }[]; totalAssets: number;
  liabilities: { group: ReportGroup; lines: ReturnType<typeof linesOf>; total: number }[]; totalLiabilities: number;
  equity: ReturnType<typeof linesOf>; profitToDate: number; totalEquity: number;
  balanced: boolean; difference: number;
}

export async function balanceSheet(tx: Tx, brandId: string, asOf: string): Promise<BalanceSheet> {
  const rows = await accountTotals(tx, brandId, { to: asOf });
  const group = (groups: ReportGroup[]) => groups.map((g) => ({ group: g, lines: linesOf(rows, [g]), total: sumBy(rows, [g]) })).filter((g) => g.lines.length);
  const assets = group(['money', 'receivable', 'inventory', 'other_current_asset', 'fixed_asset']);
  const liabilities = group(['payable', 'tax_liability', 'other_liability', 'loan']);
  const totalAssets = rows.filter((r) => r.type === 'asset').reduce((s, r) => s + natural(r), 0);
  const totalLiabilities = rows.filter((r) => r.type === 'liability').reduce((s, r) => s + natural(r), 0);
  // Drawings are equity with a debit balance: shown as a negative line.
  const equity = rows.filter((r) => r.type === 'equity' && (r.debit || r.credit)).map((r) => ({ id: r.id, code: r.code, name: r.name, key: r.key, amount: r.credit - r.debit }));
  const income = rows.filter((r) => r.type === 'income').reduce((s, r) => s + (r.credit - r.debit), 0);
  const expense = rows.filter((r) => r.type === 'expense').reduce((s, r) => s + (r.debit - r.credit), 0);
  const profitToDate = income - expense;
  const totalEquity = equity.reduce((s, e) => s + e.amount, 0) + profitToDate;
  const difference = totalAssets - totalLiabilities - totalEquity;
  return { asOf, assets, totalAssets, liabilities, totalLiabilities, equity, profitToDate, totalEquity, balanced: difference === 0, difference };
}

export async function trialBalance(tx: Tx, brandId: string, asOf: string) {
  const rows = (await accountTotals(tx, brandId, { to: asOf })).filter((r) => r.debit || r.credit);
  const lines = rows.map((r) => { const net = r.debit - r.credit; return { code: r.code, name: r.name, type: r.type, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 }; });
  const debit = lines.reduce((s, l) => s + l.debit, 0), credit = lines.reduce((s, l) => s + l.credit, 0);
  return { asOf, lines, debit, credit, balanced: debit === credit };
}

/**
 * Cash flow (direct method) from money-account movements. Each entry's net effect on bank, cash and wallets is
 * classified by what is on the other side: owner capital, withdrawals, loans or opening balances -> financing (opening
 * balances shown separately); equipment -> investing; moves between own accounts are excluded; everything else operating.
 */
export async function cashFlow(tx: Tx, brandId: string, from: string, to: string) {
  const rows = await tx`
    with e as (
      select e.id,
             sum(case when a.report_group = 'money' then l.debit_minor - l.credit_minor else 0 end) as net_cash,
             bool_or(a.report_group in ('capital', 'drawings', 'loan')) as fin,
             bool_or(a.report_group = 'opening_equity') as opening,
             bool_or(a.report_group = 'fixed_asset') as inv,
             bool_or(a.report_group <> 'money') as has_other,
             bool_or(a.report_group = 'money') as has_money
        from profit.journal_entries e join profit.journal_lines l on l.entry_id = e.id join profit.accounts a on a.id = l.account_id
       where e.brand_id = ${brandId} and e.entry_date between ${from} and ${to}
       group by e.id)
    select case when not has_money then 'none' when not has_other then 'internal' when opening then 'opening' when fin then 'financing'
                when inv then 'investing' else 'operating' end as section,
           coalesce(sum(case when net_cash > 0 then net_cash end), 0) as inflow,
           coalesce(sum(case when net_cash < 0 then -net_cash end), 0) as outflow
      from e group by 1`;
  const get = (s: string) => { const r = rows.find((x) => x.section === s); return { inflow: toMinor(r?.inflow ?? 0), outflow: toMinor(r?.outflow ?? 0) }; };
  const [ob] = await tx`select coalesce(sum(l.debit_minor - l.credit_minor), 0) as v from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id
                        join profit.accounts a on a.id = l.account_id where e.brand_id = ${brandId} and a.report_group = 'money' and e.entry_date < ${from}`;
  const [cb] = await tx`select coalesce(sum(l.debit_minor - l.credit_minor), 0) as v from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id
                        join profit.accounts a on a.id = l.account_id where e.brand_id = ${brandId} and a.report_group = 'money' and e.entry_date <= ${to}`;
  const sections = { operating: get('operating'), investing: get('investing'), financing: get('financing'), opening: get('opening') };
  const net = Object.values(sections).reduce((s, x) => s + x.inflow - x.outflow, 0);
  const opening = toMinor(ob!.v), closing = toMinor(cb!.v);
  return { from, to, opening, closing, sections, net, reconciles: opening + net === closing };
}

/** Balances per money account (bank, cash, wallets) as of a date. */
export async function moneyBalances(tx: Tx, brandId: string, asOf: string) {
  return (await accountTotals(tx, brandId, { to: asOf })).filter((r) => r.group === 'money').map((r) => ({ id: r.id, name: r.name, kind: r.moneyKind, balance: r.debit - r.credit }));
}

export async function vendorBalances(tx: Tx, brandId: string) {
  const rows = await tx`
    select p.id, p.name, p.vendor_type, p.payment_terms_days,
      coalesce((select sum(t.total_minor) from profit.transactions t where t.party_id = p.id and t.status = 'posted' and t.kind in ('expense', 'purchase', 'asset_purchase')), 0) as purchased,
      coalesce((select sum(t.paid_now_minor) from profit.transactions t where t.party_id = p.id and t.status = 'posted' and t.kind in ('expense', 'purchase', 'asset_purchase')), 0)
        + coalesce((select sum(t.total_minor) from profit.transactions t where t.party_id = p.id and t.status = 'posted' and t.kind = 'supplier_payment'), 0) as paid,
      coalesce((select sum(l.credit_minor - l.debit_minor) from profit.journal_lines l join profit.accounts a on a.id = l.account_id where l.party_id = p.id and a.system_key = 'ap'), 0) as outstanding,
      coalesce((select sum(l.debit_minor - l.credit_minor) from profit.journal_lines l join profit.accounts a on a.id = l.account_id where l.party_id = p.id and a.system_key = 'supplier_advance'), 0) as advances,
      (select min(coalesce(t.due_date, t.txn_date + coalesce(p.payment_terms_days, 0))) from profit.transactions t
        where t.party_id = p.id and t.status = 'posted' and t.kind in ('expense', 'purchase', 'asset_purchase', 'opening_balance')
          and t.total_minor - t.paid_now_minor - coalesce((select sum(a.amount_minor) from profit.allocations a where a.document_id = t.id), 0) > 0) as next_due
    from profit.parties p where p.brand_id = ${brandId} and p.kind = 'vendor' and not p.is_archived
    order by p.name`;
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, type: r.vendor_type as string, purchased: toMinor(r.purchased), paid: toMinor(r.paid),
    outstanding: toMinor(r.outstanding), advances: toMinor(r.advances), nextDue: r.next_due ? String(r.next_due instanceof Date ? r.next_due.toISOString() : r.next_due).slice(0, 10) : null }));
}

export async function customerBalances(tx: Tx, brandId: string) {
  const rows = await tx`
    select p.id, p.name,
      coalesce((select sum(l.debit_minor - l.credit_minor) from profit.journal_lines l join profit.accounts a on a.id = l.account_id where l.party_id = p.id and a.system_key = 'ar'), 0) as owed,
      coalesce((select sum(l.credit_minor - l.debit_minor) from profit.journal_lines l join profit.accounts a on a.id = l.account_id where l.party_id = p.id and a.system_key = 'customer_advance'), 0) as advances
    from profit.parties p where p.brand_id = ${brandId} and p.kind = 'customer' order by p.name`;
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, owed: toMinor(r.owed), advances: toMinor(r.advances) })).filter((r) => r.owed || r.advances);
}

/** Supplier ledger: every posted line on the payable/advance accounts for this vendor, with a running balance. */
export async function vendorStatement(tx: Tx, brandId: string, vendorId: string) {
  const rows = await tx`
    select e.entry_date, e.description, t.number, t.reference, t.due_date, a.system_key, l.debit_minor, l.credit_minor
      from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id join profit.accounts a on a.id = l.account_id
      left join profit.transactions t on t.id = e.transaction_id
     where l.brand_id = ${brandId} and l.party_id = ${vendorId} and a.system_key in ('ap', 'supplier_advance')
     order by e.entry_date, e.entry_number, l.id`;
  let bal = 0;
  return rows.map((r) => {
    // Balance owed to the vendor: payable credits increase it; payments (debits) and advances reduce it.
    const delta = r.system_key === 'ap' ? toMinor(r.credit_minor) - toMinor(r.debit_minor) : -(toMinor(r.debit_minor) - toMinor(r.credit_minor));
    bal += delta;
    return { date: String(r.entry_date instanceof Date ? r.entry_date.toISOString() : r.entry_date).slice(0, 10), description: r.description as string, number: r.number as string | null,
      reference: r.reference as string | null, billed: delta > 0 ? delta : 0, paid: delta < 0 ? -delta : 0, balance: bal };
  });
}

/** Product profitability from sale and return lines (cost snapshots taken at sale time). */
export async function productProfitability(tx: Tx, brandId: string, from: string, to: string) {
  const rows = await tx`
    select p.id, p.sku, p.name,
      coalesce(sum(case when t.kind = 'sale' then l.quantity end), 0) as qty_sold,
      coalesce(sum(case when t.kind = 'return' then l.quantity end), 0) as qty_returned,
      coalesce(sum(case when t.kind = 'sale' then l.amount_minor else -l.amount_minor end), 0) as net_revenue,
      coalesce(sum(case when l.unit_cost_minor is null then 0
                        when t.kind = 'sale' then round(l.unit_cost_minor * l.quantity)
                        when l.condition = 'resalable' then -round(l.unit_cost_minor * l.quantity) else 0 end), 0) as cost,
      coalesce(sum(case when t.kind = 'return' and l.condition <> 'resalable' and l.unit_cost_minor is not null then round(l.unit_cost_minor * l.quantity) else 0 end), 0) as loss,
      bool_or(l.unit_cost_minor is null) as cost_missing
    from profit.transaction_lines l join profit.transactions t on t.id = l.transaction_id
    join profit.products p on p.id = l.product_id
    where t.brand_id = ${brandId} and t.status = 'posted' and t.kind in ('sale', 'return') and t.txn_date between ${from} and ${to}
    group by p.id order by net_revenue desc`;
  return rows.map((r) => {
    const revenue = toMinor(r.net_revenue), cost = toMinor(r.cost), loss = toMinor(r.loss);
    const profit = revenue - cost - loss;
    return { id: r.id as string, sku: r.sku as string, name: r.name as string, qtySold: Number(r.qty_sold), qtyReturned: Number(r.qty_returned), revenue, cost, returnLoss: loss,
      grossProfit: profit, marginBp: ratioBp(profit, revenue), costMissing: Boolean(r.cost_missing) };
  });
}

/** Expense breakdown by plain-language category (falls back to account name), for a period. */
export async function expenseBreakdown(tx: Tx, brandId: string, from: string, to: string) {
  const rows = await tx`
    select coalesce(c.name, a.name) as label, a.report_group, sum(l.debit_minor - l.credit_minor) as amount
      from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id join profit.accounts a on a.id = l.account_id
      left join profit.categories c on c.id = l.category_id
     where e.brand_id = ${brandId} and a.type = 'expense' and e.entry_date between ${from} and ${to}
     group by 1, 2 having sum(l.debit_minor - l.credit_minor) <> 0 order by 3 desc`;
  return rows.map((r) => ({ label: r.label as string, group: r.report_group as string, amount: toMinor(r.amount) }));
}

/** Daily net sales, gross profit and operating profit, for the trend chart. */
export async function dailyTrend(tx: Tx, brandId: string, from: string, to: string) {
  const rows = await tx`
    select e.entry_date as day,
      sum(case when a.report_group = 'revenue' then l.credit_minor - l.debit_minor when a.report_group = 'contra_revenue' then l.credit_minor - l.debit_minor else 0 end) as net_sales,
      sum(case when a.report_group = 'cogs' then l.debit_minor - l.credit_minor else 0 end) as cogs,
      sum(case when a.type = 'income' then l.credit_minor - l.debit_minor when a.type = 'expense' and a.report_group <> 'income_tax' then -(l.debit_minor - l.credit_minor) else 0 end) as profit
      from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id join profit.accounts a on a.id = l.account_id
     where e.brand_id = ${brandId} and e.entry_date between ${from} and ${to}
     group by 1 order by 1`;
  return rows.map((r) => {
    const netSales = toMinor(r.net_sales), cogs = toMinor(r.cogs);
    return { day: String(r.day instanceof Date ? r.day.toISOString() : r.day).slice(0, 10), netSales, grossProfit: netSales - cogs, profit: toMinor(r.profit) };
  });
}

/** Founder dashboard: plain-language headline numbers for a period plus the position today. */
export async function dashboard(tx: Tx, brandId: string, from: string, to: string, today: string) {
  const pnl = await profitAndLoss(tx, brandId, from, to);
  const todayPnl = await profitAndLoss(tx, brandId, today, today);
  const bs = await balanceSheet(tx, brandId, today);
  const position = await accountTotals(tx, brandId, { to: today });
  const bal = (keys: string[]) => position.filter((r) => r.key && keys.includes(r.key)).reduce((s, r) => s + natural(r), 0);
  const cf = await cashFlow(tx, brandId, from, to);
  const moneyIn = cf.sections.operating.inflow + cf.sections.investing.inflow + cf.sections.financing.inflow;
  const moneyOut = cf.sections.operating.outflow + cf.sections.investing.outflow + cf.sections.financing.outflow;
  const [sales] = await tx`select count(*)::int as n from profit.transactions where brand_id = ${brandId} and kind = 'sale' and status = 'posted' and txn_date between ${from} and ${to}`;
  const orders = sales!.n as number;
  return {
    pnl, todayProfit: todayPnl.netProfit, todayProvisional: todayPnl.completeness.status === 'provisional',
    moneyIn, moneyOut,
    moneyAvailable: position.filter((r) => r.group === 'money').reduce((s, r) => s + natural(r), 0),
    moneyWeOwe: bal(['ap']), taxOwed: bal(['output_tax']), otherOwed: bal(['customer_advance', 'loans']),
    moneyOwedToUs: bal(['ar', 'cod_receivable']), supplierAdvances: bal(['supplier_advance']),
    inventoryValue: bal(['inventory']), capitalInvested: bal(['owner_capital', 'opening_equity']), withdrawals: bal(['owner_drawings']),
    workingCapital: position.filter((r) => ['money', 'receivable', 'inventory', 'other_current_asset'].includes(r.group)).reduce((s, r) => s + natural(r), 0)
      - position.filter((r) => ['payable', 'tax_liability', 'other_liability'].includes(r.group)).reduce((s, r) => s + natural(r), 0),
    orders, profitPerOrder: orders ? Math.round(pnl.netProfit / orders) : null,
    balanced: bs.balanced,
    expenses: await expenseBreakdown(tx, brandId, from, to),
    trend: await dailyTrend(tx, brandId, from, to),
  };
}

/** Supporting records behind a number: the journal lines on an account (or account group) in a period. */
export async function drilldown(tx: Tx, brandId: string, f: { accountId?: string; group?: string; from: string; to: string }) {
  const rows = await tx`
    select e.entry_date, e.entry_number, e.description, t.id as transaction_id, t.number, a.name as account, l.debit_minor, l.credit_minor, p.name as party, pr.name as product, c.name as category
      from profit.journal_lines l join profit.journal_entries e on e.id = l.entry_id join profit.accounts a on a.id = l.account_id
      left join profit.transactions t on t.id = e.transaction_id left join profit.parties p on p.id = l.party_id
      left join profit.products pr on pr.id = l.product_id left join profit.categories c on c.id = l.category_id
     where l.brand_id = ${brandId} and e.entry_date between ${f.from} and ${f.to}
       and (${f.accountId ?? null}::uuid is null or a.id = ${f.accountId ?? null}::uuid)
       and (${f.group ?? null}::text is null or a.report_group = ${f.group ?? null}::text)
     order by e.entry_date desc, e.entry_number desc limit 500`;
  return rows.map((r) => ({ date: String(r.entry_date instanceof Date ? r.entry_date.toISOString() : r.entry_date).slice(0, 10), entry: Number(r.entry_number), description: r.description as string,
    transactionId: r.transaction_id as string | null, number: r.number as string | null, account: r.account as string, debit: toMinor(r.debit_minor), credit: toMinor(r.credit_minor),
    party: r.party as string | null, product: r.product as string | null, category: r.category as string | null }));
}

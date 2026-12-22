import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { resolvePeriod } from '@/modules/profit/periods';
import { dashboard } from '@/modules/profit/reports';
import { Card, LinkButton, Notice, PageHeader } from '@/components/ui';
import { Kpi, Money, Pct, PeriodPicker, Section } from '@/components/profit/ui';
import { ExpenseBars, TrendChart } from '@/components/profit/charts';
import { estimateCosts, type CostEstimates } from '@/modules/profit/estimate';
import { QUICK_ACTIONS } from './nav';

export const metadata = { title: 'Dashboard' };

export default async function ProfitHome({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const period = resolvePeriod(sp, staff.brand.timezone, staff.settings.fiscal_year_start_month);
  const d = await asUser(staff.userId, (tx) => dashboard(tx, staff.brand.id, period.from, period.to, staff.today));
  const [counts] = await asUser(staff.userId, (tx) => tx`select count(*)::int as n from profit.transactions where brand_id = ${staff.brand.id}`);
  const [shop] = await asUser(staff.userId, (tx) => tx`select status from core.stores where brand_id = ${staff.brand.id} order by status = 'verified' desc limit 1`);
  const [fin] = await asUser(staff.userId, (tx) => tx`select cost_estimates, (select min(txn_date)::text from profit.transactions where brand_id = ${staff.brand.id} and kind = 'sale' and status = 'posted') as first_sale
    from profit.brand_settings where brand_id = ${staff.brand.id}`);
  const p = d.pnl;
  const est = estimateCosts((fin?.cost_estimates ?? {}) as CostEstimates, { orders: d.orders, from: period.from, to: period.to, firstSale: fin?.first_sale ?? null, missing: p.completeness.missingCosts });
  const [estLow, estHigh] = [est.reduce((a, r) => a + r.low, 0), est.reduce((a, r) => a + r.high, 0)];
  const prov = p.completeness.status === 'provisional' || p.completeness.missingCosts.length > 0;
  const q = `from=${period.from}&to=${period.to}`;

  return (
    <>
      <PageHeader title={`${staff.brand.name}: how the business is doing`} description="Every number comes from recorded transactions. Click a number to see the records behind it."
        actions={QUICK_ACTIONS.map((a) => <LinkButton key={a.href} href={a.href} size="sm" variant={a.label === 'Record Sale' ? 'accent' : 'outline'}>{a.label}</LinkButton>)} />
      {counts!.n === 0 && (
        <Notice tone="info">Nothing has been recorded yet. Start with <a className="font-semibold underline" href="/profit/setup">opening balances</a>, then record sales and expenses. No figures are shown until there is data.</Notice>
      )}
      <div className="mb-4"><PeriodPicker period={period} action="/profit" /></div>
      <Notice tone={prov ? 'warn' : 'info'}>
        <strong>{prov ? 'Provisional figures.' : 'Unreconciled management figures.'}</strong> {p.completeness.reasons.join(' ')}{' '}{shop?.status === 'verified' ? 'Shopify orders are booked automatically every 15 minutes; expenses are entered by hand.' : 'Data source: manual entries in Madvert Profit (Shopify is not connected).'}
      </Notice>

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Money In" value={d.moneyIn} cur={cur} hint="Cash that came into bank, cash and wallets in this period (sales collected, payments received, capital). Transfers between your own accounts are excluded." href={`/profit/ledger?group=money&dir=in&${q}`} />
        <Kpi label="Money Out" value={d.moneyOut} cur={cur} hint="Cash that left bank, cash and wallets in this period (supplier payments, expenses paid, refunds, withdrawals)." href={`/profit/ledger?group=money&dir=out&${q}`} />
        <Kpi label="Money Available" value={d.moneyAvailable} cur={cur} hint="Total of all bank, cash and wallet balances today." href="/profit/money" />
        <Kpi label="Money We Owe" value={d.moneyWeOwe} cur={cur} hint="Unpaid supplier bills today." href="/profit/owe" sub={d.taxOwed ? <>Plus sales tax collected: <Money v={d.taxOwed} cur={cur} /></> : undefined} />
        <Kpi label="Money Owed to Us" value={d.moneyOwedToUs} cur={cur} hint="Unpaid customer sales and COD not yet paid out." href="/profit/owed" />
        <Kpi label="Today's Profit" value={d.todayProfit} cur={cur} hint="Net sales today minus product costs and all expenses recorded for today." tone={d.todayProvisional ? 'provisional' : undefined} href={`/profit/reports?r=pnl&preset=today`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.2fr_1fr]">
        <Section title="Profit for the period" description="Recognized on the sale date. Sales tax collected is not revenue. Customer payments for earlier sales are not counted again."
          action={<a className="text-xs font-semibold text-electric" href={`/profit/reports?r=pnl&${q}&preset=custom`}>Full P&amp;L</a>}>
          <div className="divide-y divide-line text-sm">
            {[
              ['Sales (incl. shipping charged)', p.grossSales, 'revenue', null],
              ['Discounts, returns and refunds', -p.deductions, 'contra_revenue', null],
              ['Net sales', p.netSales, null, null],
              ['Product costs', -p.cogs, 'cogs', null],
              ['Gross profit', p.grossProfit, null, p.grossMarginBp],
              ['Advertising, courier, packaging, fees, losses', -p.totalVariable, 'variable_cost', null],
              ['Contribution profit', p.contributionProfit, null, p.contributionMarginBp],
              ['Salaries, rent, software and other overheads', -p.totalOperating, 'operating_expense', null],
              ['Operating profit', p.operatingProfit, null, p.operatingMarginBp],
              ['Net profit', p.netProfit, null, p.netMarginBp],
            ].map(([label, v, group, bp]) => (
              <div key={label as string} className={`flex items-center justify-between px-5 py-2.5 ${group ? '' : 'font-bold'}`}>
                <span>{label as string}</span>
                <span className="flex items-center gap-4">
                  {bp !== null && <span className="text-xs font-normal text-muted">margin <Pct bp={bp as number} /></span>}
                  {group ? <a href={`/profit/ledger?group=${group}&${q}`} className="hover:underline"><Money v={v as number} cur={cur} /></a> : <Money v={v as number} cur={cur} />}
                </span>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-px border-t border-line bg-line text-xs sm:grid-cols-3">
            <div className="bg-surface px-5 py-3"><p className="text-muted">Sales recorded</p><p className="text-base font-bold">{d.orders}</p></div>
            <div className="bg-surface px-5 py-3"><p className="text-muted">Profit per sale</p><p className="text-base font-bold"><Money v={d.profitPerOrder} cur={cur} /></p></div>
            <div className="bg-surface px-5 py-3"><p className="text-muted">Books balance</p><p className={`text-base font-bold ${d.balanced ? 'text-ok' : 'text-bad'}`}>{d.balanced ? 'Yes' : 'No: check trial balance'}</p></div>
          </div>
        </Section>

        <Section title="Where the money went" description="Expenses by category for the period (product costs included).">
          <div className="p-4">{d.expenses.length ? <ExpenseBars data={d.expenses} /> : <p className="py-8 text-center text-xs text-muted">No expenses recorded in this period.</p>}</div>
        </Section>
      </div>

      {est.length > 0 && (
        <Section title="Estimated profit after usual costs" description="An estimate, not the books: it fills in costs you have not recorded yet with the usual rates you gave." action={<a className="text-xs font-semibold text-electric" href="/profit/settings">Change rates</a>}>
          <div className="divide-y divide-line text-sm">
            <div className="flex items-center justify-between px-5 py-2.5"><span>Net profit recorded so far</span><Money v={p.netProfit} cur={cur} /></div>
            {est.map((r) => <div key={r.label} className="flex items-center justify-between gap-4 px-5 py-2.5"><span>{r.label} <span className="text-xs text-muted">{r.how}</span></span>
              <span className="whitespace-nowrap">{r.low === r.high ? <Money v={-r.low} cur={cur} /> : <><Money v={-r.low} cur={cur} /> to <Money v={-r.high} cur={cur} /></>}</span></div>)}
            <div className="flex items-center justify-between px-5 py-2.5 font-bold"><span>Estimated profit</span><span className="whitespace-nowrap">{estLow === estHigh ? <Money v={p.netProfit - estLow} cur={cur} /> : <><Money v={p.netProfit - estHigh} cur={cur} /> to <Money v={p.netProfit - estLow} cur={cur} /></>}</span></div>
          </div>
          {(p.completeness.missingCostSales > 0 || p.completeness.missingCosts.some((c) => !est.some((r) => r.label === c))) && <p className="border-t border-line px-5 py-3 text-xs text-muted">Still not included: {[p.completeness.missingCostSales > 0 ? 'product cost' : '', ...p.completeness.missingCosts.filter((c) => !est.some((r) => r.label === c))].filter(Boolean).join(', ')}. Real profit is lower by those amounts.</p>}
        </Section>
      )}

      <Section title="Daily net sales and profit" description="Profit here is before income tax. Days without transactions are not shown.">
        <div className="p-4">{d.trend.length ? <TrendChart data={d.trend} /> : <p className="py-8 text-center text-xs text-muted">No transactions in this period.</p>}</div>
      </Section>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Inventory value" value={d.inventoryValue} cur={cur} hint="Stock at cost: purchases into inventory minus product costs of goods sold, written off or lost." href={`/profit/ledger?group=inventory&from=2000-01-01&to=${staff.today}`} />
        <Kpi label="Capital invested" value={d.capitalInvested} cur={cur} hint="Owner capital plus opening balances brought into the books." href={`/profit/ledger?group=capital&from=2000-01-01&to=${staff.today}`} />
        <Kpi label="Owner withdrawals" value={d.withdrawals} cur={cur} hint="Money the owners took out of the business (not an expense)." href={`/profit/ledger?group=drawings&from=2000-01-01&to=${staff.today}`} />
        <Kpi label="Working capital" value={d.workingCapital} cur={cur} hint="Money, receivables, inventory and advances, minus what is owed to suppliers, tax and customers." />
      </div>
      <Card className="mt-6 p-4 text-xs text-muted">
        Not yet included automatically: Shopify payouts, Madvert Track courier costs and COD settlements, Meta Ads spend, email marketing, forecasting and the AI advisor. They are listed with their status in Integrations and in the feature checklist; only the section marked as an estimate is estimated.
      </Card>
    </>
  );
}

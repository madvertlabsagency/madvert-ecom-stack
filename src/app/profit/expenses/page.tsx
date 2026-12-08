import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { resolvePeriod } from '@/modules/profit/periods';
import { categories, moneyAccounts, parties, products, transactions } from '@/modules/profit/queries';
import { formatMinor } from '@/modules/profit/money';
import { Button, Empty, LinkButton, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, KIND_LABEL, Money, PeriodPicker, Section, StatusBadge } from '@/components/profit/ui';
import { approveAction } from '../actions';
import { ExpenseForm } from '../expense-form';
import { VoidForm } from '../void-form';

export const metadata = { title: 'Expenses' };

export default async function Expenses({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const period = resolvePeriod(sp, staff.brand.timezone, staff.settings.fiscal_year_start_month);
  const [accounts, vendors, cats, prods, rows] = await asUser(staff.userId, async (tx) => [
    await moneyAccounts(tx, staff.brand.id), await parties(tx, staff.brand.id, 'vendor'), await categories(tx, staff.brand.id), await products(tx, staff.brand.id, staff.today),
    await transactions(tx, staff.brand.id, { kinds: ['expense', 'purchase', 'asset_purchase'], from: period.from, to: period.to }),
  ] as const);
  const sections = [...new Set(cats.map((c) => c.section))];
  const pending = rows.filter((r) => r.status === 'pending_approval');

  return (
    <>
      <PageHeader title="Expenses and purchases" description="Stock and raw-material purchases go to Inventory and become product costs when sold, so they are never counted twice. Equipment goes to Assets." />
      <Flash sp={sp} />
      <ExpenseForm cur={cur} today={staff.today} accounts={accounts} vendors={vendors} cats={cats} sections={sections} prods={prods} back="/profit/expenses" />

      {pending.length > 0 && (
        <Section title="Waiting for approval" description="Prepared from receipts or imports. Nothing is in the books until approved.">
          <Table><thead><tr><Th>Date</Th><Th>No.</Th><Th>Vendor</Th><Th>Category</Th><Th className="text-right">Total</Th><Th /></tr></thead>
            <tbody>{pending.map((r) => (
              <tr key={r.id}><Td>{r.date}</Td><Td>{r.number}</Td><Td>{r.party}</Td><Td>{r.category}</Td><Td className="text-right"><Money v={r.total} cur={cur} /></Td>
                <Td><form action={approveAction}><input type="hidden" name="id" value={r.id} /><Button size="sm">Approve and post</Button></form></Td></tr>
            ))}</tbody></Table>
        </Section>
      )}

      <Section title="Expenses in this period" action={<div className="flex gap-2"><LinkButton size="sm" variant="outline" href={`/profit/export/expenses?format=csv&from=${period.from}&to=${period.to}`}>Export CSV</LinkButton><LinkButton size="sm" variant="outline" href={`/profit/export/expenses?format=xlsx&from=${period.from}&to=${period.to}`}>Excel</LinkButton></div>}>
        <div className="border-b border-line p-4"><PeriodPicker period={period} action="/profit/expenses" /></div>
        {rows.length === 0 ? <Empty title="No expenses in this period" /> : (
          <Table>
            <thead><tr><Th>Date</Th><Th>No.</Th><Th>Type</Th><Th>Category</Th><Th>Vendor</Th><Th>Invoice</Th><Th className="text-right">Total</Th><Th className="text-right">Unpaid</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <Td>{r.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${r.id}`}>{r.number}</a></Td><Td>{KIND_LABEL[r.kind]}</Td><Td>{r.category}</Td><Td>{r.party ?? ''}</Td><Td>{r.reference ?? ''}</Td>
                <Td className="text-right"><Money v={r.total} cur={cur} />{r.currency !== cur && r.originalTotal !== null && <div className="text-[11px] text-muted">{formatMinor(r.originalTotal, r.currency)}</div>}</Td>
                <Td className="text-right">{r.outstanding ? <Money v={r.outstanding} cur={cur} /> : '–'}</Td><Td><StatusBadge status={r.status} /></Td>
                <Td>{r.status === 'posted' && <VoidForm id={r.id} back="/profit/expenses" />}</Td>
              </tr>
            ))}</tbody>
          </Table>
        )}
      </Section>
    </>
  );
}


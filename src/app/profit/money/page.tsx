import { asUser } from '@/core/db';
import { requireFinance, newKey } from '@/modules/profit/context';
import { moneyAccounts, transactions } from '@/modules/profit/queries';
import { moneyBalances } from '@/modules/profit/reports';
import { Button, Card, Empty, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { AccountOptions, Flash, KIND_LABEL, Money, Section, StatusBadge } from '@/components/profit/ui';
import { addMoneyAccountAction, ownerMoneyAction } from '../actions';
import { VoidForm } from '../void-form';

export const metadata = { title: 'Bank & Cash' };

export default async function MoneyPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const [accounts, balances, recent] = await asUser(staff.userId, async (tx) => [
    await moneyAccounts(tx, staff.brand.id), await moneyBalances(tx, staff.brand.id, staff.today),
    await transactions(tx, staff.brand.id, { kinds: ['capital', 'withdrawal', 'transfer', 'opening_balance', 'supplier_payment', 'customer_payment'], limit: 50 }),
  ] as const);
  const total = balances.reduce((s, b) => s + b.balance, 0);

  return (
    <>
      <PageHeader title="Bank & Cash" description="Money Available is the total of these balances. Owner capital and withdrawals change what the business has, but are never profit or expense." />
      <Flash sp={sp} />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4"><p className="text-xs font-semibold text-muted">Money Available</p><p className="mt-1 text-xl font-extrabold"><Money v={total} cur={cur} /></p></Card>
        {balances.map((b) => (
          <a key={b.id} href={`/profit/ledger?account=${b.id}&from=2000-01-01&to=${staff.today}`}>
            <Card className="h-full p-4 hover:border-electric"><p className="text-xs font-semibold text-muted">{b.name} <span className="font-normal">({b.kind})</span></p><p className="mt-1 text-xl font-extrabold"><Money v={b.balance} cur={cur} /></p></Card>
          </a>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Add Capital or record a withdrawal" description="Capital: money the owners put in. Withdrawal: money the owners take out for themselves.">
          <form id="owner" action={ownerMoneyAction} className="grid gap-3 p-5 sm:grid-cols-2">
            <input type="hidden" name="key" value={newKey()} />
            <Label>Type<Select name="kind"><option value="capital">Add Capital</option><option value="withdrawal">Owner withdrawal</option></Select></Label>
            <Label>Date<Input type="date" name="date" defaultValue={staff.today} required /></Label>
            <Label>Account<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
            <Label>Amount<Input name="amount" inputMode="decimal" required /></Label>
            <Label className="sm:col-span-2">Notes<Input name="notes" /></Label>
            <Button className="sm:w-fit">Save</Button>
          </form>
        </Section>
        <Section title="Transfer Money" description="Between your own accounts, e.g. cash deposited to bank. Not income or expense; a bank fee is an expense.">
          <form id="transfer" action={ownerMoneyAction} className="grid gap-3 p-5 sm:grid-cols-2">
            <input type="hidden" name="key" value={newKey()} /><input type="hidden" name="kind" value="transfer" />
            <Label>Date<Input type="date" name="date" defaultValue={staff.today} required /></Label>
            <Label>Amount<Input name="amount" inputMode="decimal" required /></Label>
            <Label>From<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
            <Label>To<Select name="toAccountId" defaultValue={accounts[1]?.id}><AccountOptions accounts={accounts} /></Select></Label>
            <Label>Fee charged<Input name="fee" inputMode="decimal" placeholder="0" /></Label>
            <Label>Notes<Input name="notes" /></Label>
            <Button className="sm:w-fit">Transfer</Button>
          </form>
        </Section>
      </div>

      <Section title="Add a bank, cash or wallet account">
        <form action={addMoneyAccountAction} className="flex flex-wrap items-end gap-3 p-5">
          <Label>Name<Input name="name" required placeholder="Meezan Bank current account" /></Label>
          <Label>Kind<Select name="moneyKind"><option value="bank">Bank</option><option value="cash">Cash</option><option value="wallet">Digital wallet</option><option value="card">Card</option></Select></Label>
          <Button variant="outline">Add account</Button>
        </form>
      </Section>

      <Section title="Recent money movements">
        {recent.length === 0 ? <Empty title="Nothing recorded yet" /> : (
          <Table><thead><tr><Th>Date</Th><Th>No.</Th><Th>Type</Th><Th>Party</Th><Th>Account</Th><Th className="text-right">Amount</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>{recent.map((r) => (
              <tr key={r.id}><Td>{r.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${r.id}`}>{r.number}</a></Td><Td>{KIND_LABEL[r.kind]}</Td><Td>{r.party ?? ''}</Td><Td>{r.moneyAccount ?? ''}</Td>
                <Td className="text-right"><Money v={r.total} cur={cur} /></Td><Td><StatusBadge status={r.status} /></Td><Td>{r.status === 'posted' && <VoidForm id={r.id} back="/profit/money" />}</Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
    </>
  );
}

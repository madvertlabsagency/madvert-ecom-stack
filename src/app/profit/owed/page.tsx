import { asUser } from '@/core/db';
import { requireFinance, newKey } from '@/modules/profit/context';
import { moneyAccounts, parties, transactions } from '@/modules/profit/queries';
import { customerBalances } from '@/modules/profit/reports';
import { Button, Empty, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { AccountOptions, Flash, Money, Section } from '@/components/profit/ui';
import { receivePaymentAction } from '../actions';

export const metadata = { title: 'Money Owed to Us' };

export default async function Owed({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const [balances, customers, accounts, open] = await asUser(staff.userId, async (tx) => [
    await customerBalances(tx, staff.brand.id), await parties(tx, staff.brand.id, 'customer'), await moneyAccounts(tx, staff.brand.id),
    (await transactions(tx, staff.brand.id, { kinds: ['sale', 'opening_balance'], limit: 1000 })).filter((t) => t.outstanding > 0 && t.party),
  ] as const);
  const total = balances.reduce((s, b) => s + b.owed, 0);
  return (
    <>
      <PageHeader title="Money Owed to Us" description="Sales not yet paid (credit, COD not yet collected). Receiving this money is not new revenue: the sale was already counted." />
      <Flash sp={sp} />
      <Section title="Receive Payment" description="Applied to the customer's oldest unpaid sales first. Extra money is kept as a customer advance.">
        <form id="receive" action={receivePaymentAction} className="grid gap-3 p-5 md:grid-cols-5">
          <input type="hidden" name="key" value={newKey()} />
          <Label>Date<Input type="date" name="date" defaultValue={staff.today} required /></Label>
          <Label>Customer<Select name="customerId" required>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Label>
          <Label>Amount<Input name="amount" inputMode="decimal" required /></Label>
          <Label>Received into<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
          <Label>Reference<Input name="reference" /></Label>
          <Button className="md:w-fit">Record payment</Button>
        </form>
      </Section>
      <Section title="Customers who owe us" action={<span className="text-lg font-extrabold"><Money v={total} cur={cur} /></span>}>
        {balances.length === 0 ? <Empty title="Nobody owes you money right now" /> : (
          <Table><thead><tr><Th>Customer</Th><Th className="text-right">Owes us</Th><Th className="text-right">Advance held</Th></tr></thead>
            <tbody>{balances.map((b) => <tr key={b.id}><Td>{b.name}</Td><Td className="text-right font-bold"><Money v={b.owed} cur={cur} /></Td><Td className="text-right">{b.advances ? <Money v={b.advances} cur={cur} /> : '–'}</Td></tr>)}</tbody></Table>
        )}
      </Section>
      <Section title="Unpaid sales">
        {open.length === 0 ? <Empty title="No unpaid sales" /> : (
          <Table><thead><tr><Th>Date</Th><Th>No.</Th><Th>Customer</Th><Th>Order</Th><Th className="text-right">Total</Th><Th className="text-right">Unpaid</Th></tr></thead>
            <tbody>{open.map((s) => <tr key={s.id}><Td>{s.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${s.id}`}>{s.number}</a></Td><Td>{s.party}</Td><Td>{s.orderRef ?? ''}</Td><Td className="text-right"><Money v={s.total} cur={cur} /></Td><Td className="text-right font-bold"><Money v={s.outstanding} cur={cur} /></Td></tr>)}</tbody></Table>
        )}
      </Section>
      <p className="text-xs text-muted">COD held by couriers will appear here once Madvert Track settlements are connected (see Integrations). A delivered parcel is never treated as collected money until a verified settlement is recorded.</p>
    </>
  );
}

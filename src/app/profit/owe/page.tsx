import { asUser } from '@/core/db';
import { formatMinor } from '@/modules/profit/money';
import { requireFinance, newKey } from '@/modules/profit/context';
import { moneyAccounts, transactions } from '@/modules/profit/queries';
import { vendorBalances } from '@/modules/profit/reports';
import { Button, Empty, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { AccountOptions, Flash, Money, Section } from '@/components/profit/ui';
import { paySupplierAction } from '../actions';

export const metadata = { title: 'Money We Owe' };

export default async function Owe({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const [vendors, accounts, bills] = await asUser(staff.userId, async (tx) => [
    await vendorBalances(tx, staff.brand.id), await moneyAccounts(tx, staff.brand.id),
    (await transactions(tx, staff.brand.id, { kinds: ['expense', 'purchase', 'asset_purchase', 'opening_balance'], limit: 1000 })).filter((t) => t.outstanding > 0 && t.party),
  ] as const);
  const owing = vendors.filter((v) => v.outstanding || v.advances);
  const total = vendors.reduce((s, v) => s + v.outstanding, 0);

  return (
    <>
      <PageHeader title="Money We Owe" description={`Unpaid supplier bills: ${owing.length} ${owing.length === 1 ? 'supplier' : 'suppliers'}, total owed shown below. Paying a bill reduces what you owe; it is not a new expense.`} />
      <Flash sp={sp} />
      <Section title="Pay Supplier" description="Applied to the oldest unpaid bills first, or to the one bill you choose. Paying more than is owed is kept as an advance with that supplier.">
        <form id="pay" action={paySupplierAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="key" value={newKey()} />
          <Label>Date<Input type="date" name="date" defaultValue={staff.today} required /></Label>
          <Label>Supplier<Select name="vendorId" defaultValue={sp.vendor ?? ''} required><option value="" disabled>Choose</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{v.outstanding ? ` (owed ${formatMinor(v.outstanding, cur)})` : ''}</option>)}</Select></Label>
          <Label>Amount paid<Input name="amount" inputMode="decimal" required /></Label>
          <Label>Paid from<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
          <Label hint="Optional: leave empty to pay oldest bills first">Specific bill<Select name="bill" defaultValue=""><option value="">Oldest first</option>{bills.map((b) => <option key={b.id} value={b.id}>{b.party}: {b.number} {b.reference ?? ''} ({formatMinor(b.outstanding, cur)} unpaid{b.currency !== cur ? `, ${b.currency} bill` : ''})</option>)}</Select></Label>
          <label className="flex items-center gap-2 self-end pb-2 text-xs text-muted"><input type="checkbox" name="settleInFull" /> Foreign-currency bill: this payment settles it in full (difference is a currency gain or loss)</label>
          <Label>Bank fee<Input name="fee" inputMode="decimal" placeholder="0" /></Label>
          <Label>Payment reference<Input name="reference" /></Label>
          <Button className="md:col-span-4 md:w-fit">Record payment</Button>
        </form>
      </Section>
      <Section title="Who we owe" description="Total owed to suppliers" action={<span className="text-lg font-extrabold"><Money v={total} cur={cur} /></span>}>
        {owing.length === 0 ? <Empty title="You don't owe any supplier right now" /> : (
          <Table><thead><tr><Th>Supplier</Th><Th className="text-right">Purchased</Th><Th className="text-right">Paid</Th><Th className="text-right">Still owed</Th><Th className="text-right">Advance with them</Th><Th>Next due</Th><Th /></tr></thead>
            <tbody>{owing.map((v) => (
              <tr key={v.id}><Td><a className="text-electric" href={`/profit/vendors/${v.id}`}>{v.name}</a></Td><Td className="text-right"><Money v={v.purchased} cur={cur} /></Td><Td className="text-right"><Money v={v.paid} cur={cur} /></Td>
                <Td className="text-right font-bold"><Money v={v.outstanding} cur={cur} /></Td><Td className="text-right">{v.advances ? <Money v={v.advances} cur={cur} /> : '–'}</Td>
                <Td className={v.nextDue && v.nextDue < staff.today ? 'font-semibold text-bad' : ''}>{v.nextDue ?? '–'}{v.nextDue && v.nextDue < staff.today ? ' (overdue)' : ''}</Td>
                <Td><a className="text-xs text-electric" href={`/profit/owe?vendor=${v.id}#pay`}>Pay</a></Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
      <Section title="Unpaid bills">
        {bills.length === 0 ? <Empty title="No unpaid bills" /> : (
          <Table><thead><tr><Th>Bill date</Th><Th>No.</Th><Th>Supplier</Th><Th>Invoice</Th><Th>Due</Th><Th className="text-right">Total</Th><Th className="text-right">Unpaid</Th></tr></thead>
            <tbody>{bills.map((b) => (
              <tr key={b.id}><Td>{b.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${b.id}`}>{b.number}</a></Td><Td>{b.party}</Td><Td>{b.reference ?? ''}</Td><Td>{b.dueDate ?? '–'}</Td>
                <Td className="text-right"><Money v={b.total} cur={cur} /></Td><Td className="text-right font-bold"><Money v={b.outstanding} cur={cur} /></Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
    </>
  );
}

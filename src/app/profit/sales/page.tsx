import { asUser } from '@/core/db';
import { requireFinance, newKey } from '@/modules/profit/context';
import { resolvePeriod } from '@/modules/profit/periods';
import { moneyAccounts, parties, products, transactions } from '@/modules/profit/queries';
import { Button, Empty, Input, Label, LinkButton, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { AccountOptions, Flash, Money, PeriodPicker, Section, StatusBadge } from '@/components/profit/ui';
import { formatMinor } from '@/modules/profit/money';
import { recordSaleAction } from '../actions';
import { VoidForm } from '../void-form';

export const metadata = { title: 'Sales' };
const CHANNELS = [['walk_in', 'Walk-in / offline cash'], ['whatsapp', 'WhatsApp'], ['instagram', 'Instagram'], ['phone', 'Telephone'], ['shopify', 'Shopify (online)'],
  ['shopify_pos', 'Shopify POS'], ['wholesale', 'Wholesale'], ['retail_partner', 'Retail partner'], ['bank_transfer', 'Bank transfer sale'], ['etsy', 'Etsy'], ['website', 'Custom website'],
  ['international', 'International'], ['other', 'Other']] as const;

export default async function Sales({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const period = resolvePeriod(sp, staff.brand.timezone, staff.settings.fiscal_year_start_month);
  const [accounts, customers, prods, sales] = await asUser(staff.userId, async (tx) => [
    await moneyAccounts(tx, staff.brand.id), await parties(tx, staff.brand.id, 'customer'), await products(tx, staff.brand.id, staff.today),
    await transactions(tx, staff.brand.id, { kinds: ['sale'], from: period.from, to: period.to }),
  ] as const);
  const live = sales.filter((s) => s.status === 'posted');
  const total = live.reduce((a, s) => a + s.total, 0), owed = live.reduce((a, s) => a + s.outstanding, 0);

  return (
    <>
      <PageHeader title="Sales" description="Online and offline sales. A sale is revenue on its date; money collected later is recorded as a payment received, never as another sale." />
      <Flash sp={sp} />
      <Section title="Record Sale" description="Prices are per unit. The product cost in force on the sale date is attached automatically; if a product has no cost, profit is marked provisional.">
        <form id="new" action={recordSaleAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="key" value={newKey()} />
          <Label>Date<Input type="date" name="date" defaultValue={staff.today} required /></Label>
          <Label>Sales channel<Select name="channel">{CHANNELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>
          <Label hint="Required when not fully paid">Customer
            <Input name="customerName" list="customers" placeholder="Name (new or existing)" />
            <datalist id="customers">{customers.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          </Label>
          <Label hint="Prevents the same order being counted twice when Shopify is connected">Shopify order number<Input name="orderRef" placeholder="#1042" /></Label>
          <div className="md:col-span-4">
            <div className="grid gap-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="grid gap-2 rounded-lg border border-line p-2 sm:grid-cols-[2fr_1.5fr_0.7fr_1fr_1fr_1fr]">
                  <Label>Product {i + 1}<Select name={`product${i}`} defaultValue=""><option value="">{i === 0 ? 'Choose product' : 'None'}</option>{prods.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku}){p.unitCost === null ? ' – cost missing' : ''}{p.price !== null ? ` – ${formatMinor(p.price, cur)}` : ''}</option>)}</Select></Label>
                  <Label>or description<Input name={`desc${i}`} placeholder="Item without a product" /></Label>
                  <Label>Qty<Input name={`qty${i}`} defaultValue="1" inputMode="decimal" /></Label>
                  <Label>Unit price<Input name={`price${i}`} inputMode="decimal" required={i === 0} /></Label>
                  <Label>Discount (line)<Input name={`discount${i}`} inputMode="decimal" placeholder="0" /></Label>
                  <Label hint="Collected for government">Sales tax<Input name={`tax${i}`} inputMode="decimal" placeholder="0" /></Label>
                </div>
              ))}
            </div>
          </div>
          <Label>Shipping charged to customer<Input name="shipping" inputMode="decimal" placeholder="0" /></Label>
          <Label>Payment status<Select name="paymentStatus" defaultValue="paid"><option value="paid">Paid in full</option><option value="partial">Partly paid</option><option value="unpaid">Unpaid (COD / credit)</option></Select></Label>
          <Label hint="Only for partly paid">Amount received now<Input name="paidNow" inputMode="decimal" /></Label>
          <Label>Received into<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
          <Label>Payment method<Select name="paymentMethod"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="cod">Cash on delivery</option><option value="card">Card</option><option value="wallet">JazzCash / Easypaisa</option><option value="other">Other</option></Select></Label>
          <Label>Receipt / invoice number<Input name="reference" /></Label>
          <Label className="md:col-span-2">Notes<Input name="notes" /></Label>
          <Button className="md:col-span-4 md:w-fit">Record sale</Button>
        </form>
      </Section>

      <Section title="Sales in this period" description={`${live.length} sales, ${formatMinor(total, cur)} including shipping and tax; ${formatMinor(owed, cur)} still unpaid.`}
        action={<div className="flex gap-2"><LinkButton size="sm" variant="outline" href={`/profit/export/sales?format=csv&from=${period.from}&to=${period.to}`}>Export CSV</LinkButton><LinkButton size="sm" variant="outline" href={`/profit/export/sales?format=xlsx&from=${period.from}&to=${period.to}`}>Excel</LinkButton></div>}>
        <div className="border-b border-line p-4"><PeriodPicker period={period} action="/profit/sales" /></div>
        {sales.length === 0 ? <Empty title="No sales in this period" /> : (
          <Table>
            <thead><tr><Th>Date</Th><Th>No.</Th><Th>Customer</Th><Th>Channel</Th><Th>Order</Th><Th className="text-right">Total</Th><Th className="text-right">Unpaid</Th><Th>Cost</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>
              {sales.map((s) => (
                <tr key={s.id}>
                  <Td>{s.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${s.id}`}>{s.number}</a></Td><Td>{s.party ?? 'Walk-in'}</Td><Td>{s.channel}</Td><Td>{s.orderRef ?? ''}</Td>
                  <Td className="text-right"><Money v={s.total} cur={cur} /></Td><Td className="text-right">{s.outstanding ? <Money v={s.outstanding} cur={cur} /> : '–'}</Td>
                  <Td><StatusBadge status={s.costStatus} /></Td><Td><StatusBadge status={s.status} /></Td>
                  <Td className="whitespace-nowrap">{s.status === 'posted' && <><a className="mr-3 text-xs text-electric" href={`/profit/returns?sale=${s.id}`}>Return / refund</a><VoidForm id={s.id} back="/profit/sales" /></>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
    </>
  );
}

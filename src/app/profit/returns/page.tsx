import { asUser } from '@/core/db';
import { formatMinor } from '@/modules/profit/money';
import { requireFinance, newKey } from '@/modules/profit/context';
import { moneyAccounts, products, saleDetail, transactions } from '@/modules/profit/queries';
import { Button, Empty, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { AccountOptions, Flash, KIND_LABEL, Money, Section, StatusBadge } from '@/components/profit/ui';
import { recordReturnAction, recordStockLossAction } from '../actions';
import { VoidForm } from '../void-form';

export const metadata = { title: 'Returns & Damage' };

export default async function Returns({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const [sale, accounts, prods, recentSales, events] = await asUser(staff.userId, async (tx) => [
    sp.sale ? await saleDetail(tx, staff.brand.id, sp.sale) : null, await moneyAccounts(tx, staff.brand.id), await products(tx, staff.brand.id, staff.today),
    (await transactions(tx, staff.brand.id, { kinds: ['sale'], limit: 100 })).filter((s) => s.status === 'posted'),
    await transactions(tx, staff.brand.id, { kinds: ['return', 'stock_loss'], limit: 100 }),
  ] as const);
  return (
    <>
      <PageHeader title="Returns, refunds and damage" description="Refunds reduce sales through a separate returns line, so revenue is never double counted. Resalable items go back to stock; damaged, expired or lost items become a loss. Courier return charges are recorded as a courier expense (category: Return-to-origin charges)." />
      <Flash sp={sp} />
      <Section title="Record a return, RTO, cancellation or refund" description="Choose the original sale first.">
        <form action="/profit/returns" className="flex flex-wrap items-end gap-2 border-b border-line p-5">
          <Label>Sale<Select name="sale" defaultValue={sp.sale ?? ''}><option value="" disabled>Choose a sale</option>{recentSales.map((s) => <option key={s.id} value={s.id}>{s.number} · {s.date} · {s.party ?? 'Walk-in'} · {formatMinor(s.total, cur)}{s.orderRef ? ` · ${s.orderRef}` : ''}</option>)}</Select></Label>
          <Button variant="outline">Continue</Button>
        </form>
        {sale && (
          <form action={recordReturnAction} className="grid gap-3 p-5 md:grid-cols-4">
            <input type="hidden" name="key" value={newKey()} /><input type="hidden" name="saleId" value={sale.id} />
            <p className="text-sm md:col-span-4">Sale <strong>{sale.number}</strong> on {sale.date} to {sale.party ?? 'walk-in customer'}, total <Money v={sale.total} cur={cur} />.</p>
            <Label>Date<Input type="date" name="date" defaultValue={staff.today} required /></Label>
            <Label>What happened<Select name="returnType"><option value="rto">Return to origin (not delivered)</option><option value="customer_return">Customer returned after delivery</option><option value="cancellation">Cancelled</option><option value="refund_only">Refund only (no goods back)</option></Select></Label>
            <Label>How it is settled<Select name="settlement" defaultValue={sale.hasCustomer ? 'reduce_receivable' : 'refund'}><option value="reduce_receivable">Customer had not paid: reduce what they owe</option><option value="refund">Refund paid back to customer</option><option value="none">No money involved</option></Select></Label>
            <Label hint="Only for refunds">Refunded from<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
            <div className="md:col-span-4">
              <Table><thead><tr><Th>Item</Th><Th className="text-right">Sold</Th><Th className="text-right">Already returned</Th><Th>Qty coming back</Th><Th>Amount refunded / cancelled</Th><Th>Condition</Th></tr></thead>
                <tbody>{sale.lines.map((l) => (
                  <tr key={l.id}><Td>{l.name}{l.unitCost === null && <span className="ml-1 text-xs text-warn">(cost missing)</span>}</Td><Td className="text-right">{l.quantity}</Td><Td className="text-right">{l.returned}</Td>
                    <Td><Input name={`qty:${l.id}`} inputMode="decimal" placeholder="0" className="w-24" /></Td>
                    <Td><Input name={`refund:${l.id}`} inputMode="decimal" placeholder={`up to ${formatMinor(l.amount, cur)}`} className="w-40" /></Td>
                    <Td><Select name={`cond:${l.id}`} className="w-40"><option value="resalable">Resalable (back to stock)</option><option value="damaged">Damaged</option><option value="expired">Expired</option><option value="lost">Lost</option></Select></Td></tr>
                ))}</tbody></Table>
            </div>
            <Label>Shipping refunded<Input name="shippingRefund" inputMode="decimal" placeholder="0" /></Label>
            <Label className="md:col-span-2">Reason<Input name="reason" placeholder="Customer refused, wrong address, damaged in transit…" /></Label>
            <Button className="self-end md:w-fit">Record</Button>
          </form>
        )}
      </Section>
      <Section title="Damaged, expired or lost stock" description="Stock that is written off without a sale. Valued at the product cost on that date.">
        <form action={recordStockLossAction} className="grid gap-3 p-5 md:grid-cols-5">
          <input type="hidden" name="key" value={newKey()} />
          <Label>Date<Input type="date" name="date" defaultValue={staff.today} required /></Label>
          <Label>Product<Select name="productId">{prods.map((p) => <option key={p.id} value={p.id}>{p.name}{p.unitCost === null ? ' (cost missing)' : ''}</option>)}</Select></Label>
          <Label>Quantity<Input name="quantity" inputMode="decimal" required /></Label>
          <Label>Condition<Select name="condition"><option value="damaged">Damaged</option><option value="expired">Expired</option><option value="lost">Lost / shrinkage</option></Select></Label>
          <Label>Reason<Input name="reason" /></Label>
          <Button className="md:w-fit">Record loss</Button>
        </form>
      </Section>
      <Section title="Recorded returns and losses">
        {events.length === 0 ? <Empty title="None recorded" /> : (
          <Table><thead><tr><Th>Date</Th><Th>No.</Th><Th>Type</Th><Th>Detail</Th><Th className="text-right">Refund / value</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>{events.map((e) => <tr key={e.id}><Td>{e.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${e.id}`}>{e.number}</a></Td><Td>{KIND_LABEL[e.kind]}{e.details.returnType ? ` (${String(e.details.returnType).replace('_', ' ')})` : ''}</Td>
              <Td className="text-xs">{String(e.details.reason ?? e.notes ?? '')}</Td><Td className="text-right"><Money v={e.total} cur={cur} /></Td><Td><StatusBadge status={e.status} /></Td><Td>{e.status === 'posted' && <VoidForm id={e.id} back="/profit/returns" />}</Td></tr>)}</tbody></Table>
        )}
      </Section>
    </>
  );
}

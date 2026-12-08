import { newKey } from '@/modules/profit/context';
import { Button, Input, Label, Select } from '@/components/ui';
import { AccountOptions, Section } from '@/components/profit/ui';
import { recordBillAction } from './actions';

export function ExpenseForm({ cur, today, accounts, vendors, cats, sections, prods, back, title = 'Add Expense', vendorId }: {
  cur: string; today: string; accounts: { id: string; name: string }[]; vendors: { id: string; name: string }[]; cats: { id: string; name: string; section: string; treatment: string }[];
  sections: string[]; prods: { id: string; name: string }[]; back: string; title?: string; vendorId?: string;
}) {
  return (
    <Section title={title} description="Pick the category in plain words; the right accounting treatment is applied. Unpaid bills appear in Money We Owe.">
      <form id="new" action={recordBillAction} className="grid gap-3 p-5 md:grid-cols-4">
        <input type="hidden" name="key" value={newKey()} /><input type="hidden" name="back" value={back} />
        <Label>Date<Input type="date" name="date" defaultValue={today} required /></Label>
        <Label>Category<Select name="categoryId" required>
          {sections.map((s) => <optgroup key={s} label={s}>{cats.filter((c) => c.section === s).map((c) => <option key={c.id} value={c.id}>{c.name}{c.treatment === 'inventory' ? ' (stock)' : c.treatment === 'asset' ? ' (asset)' : ''}</option>)}</optgroup>)}
        </Select></Label>
        <Label>Vendor<Select name="vendorId" defaultValue={vendorId ?? ''}><option value="">None / new vendor</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Label>
        <Label hint="Creates the vendor if new">or new vendor name<Input name="vendorName" /></Label>
        <Label>Amount (before tax)<Input name="amount" inputMode="decimal" required /></Label>
        <Label>Tax on the invoice<Input name="tax" inputMode="decimal" placeholder="0" /></Label>
        <label className="flex items-center gap-2 self-end pb-2 text-xs text-muted"><input type="checkbox" name="taxRecoverable" /> Tax is recoverable (claimable input tax)</label>
        <Label>Description<Input name="description" /></Label>
        <Label>Payment status<Select name="paymentStatus" defaultValue="paid"><option value="paid">Paid in full</option><option value="unpaid">Not paid yet</option><option value="partial">Partly paid</option></Select></Label>
        <Label hint="Only for partly paid">Amount paid now<Input name="paidNow" inputMode="decimal" /></Label>
        <Label>Paid from<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
        <Label>Due date (if unpaid)<Input type="date" name="dueDate" /></Label>
        <Label>Invoice number<Input name="reference" /></Label>
        <Label>Payment reference<Input name="paymentReference" /></Label>
        <Label hint={`Leave as ${cur} unless the invoice is in another currency`}>Invoice currency<Input name="currency" defaultValue={cur} maxLength={3} /></Label>
        <Label hint={`1 unit of invoice currency in ${cur}`}>Exchange rate<Input name="fxRate" inputMode="decimal" placeholder="e.g. 280.50" /></Label>
        <Label hint="For stock purchases of a specific product">Product<Select name="productId" defaultValue=""><option value="">–</option>{prods.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Label>
        <Label className="md:col-span-3">Notes<Input name="notes" /></Label>
        <Button className="md:col-span-4 md:w-fit">Save</Button>
      </form>
    </Section>
  );
}

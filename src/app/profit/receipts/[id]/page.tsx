import { notFound } from 'next/navigation';
import { formatMinor } from '@/modules/profit/money';
import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { categories, moneyAccounts, parties } from '@/modules/profit/queries';
import { possibleDuplicates } from '@/modules/profit/receipts';
import type { ReceiptExtractionT } from '@/modules/profit/ai/types';
import { Badge, Button, Input, Label, Notice, PageHeader, Select } from '@/components/ui';
import { AccountOptions, Flash, Section } from '@/components/profit/ui';
import { postReceipt } from '../actions';

export const metadata = { title: 'Review receipt' };

export default async function ReviewReceipt({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const data = await asUser(staff.userId, async (tx) => {
    const [d] = await tx`select * from profit.documents where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!d) return null;
    const x = d.extraction as ReceiptExtractionT | null;
    return { d, x, dups: await possibleDuplicates(tx, staff.brand.id, x), cats: await categories(tx, staff.brand.id), vendors: await parties(tx, staff.brand.id, 'vendor'), accounts: await moneyAccounts(tx, staff.brand.id) };
  });
  if (!data) notFound();
  const { d, x, dups, cats, vendors, accounts } = data;
  const vendorMatch = x?.vendor_name ? vendors.find((v) => v.name.toLowerCase() === x.vendor_name!.toLowerCase()) : undefined;
  const cat = x?.suggested_category ? cats.find((c) => c.key === x.suggested_category) : undefined;
  const unsure = (f: string) => x?.uncertain_fields.includes(f) ? <Badge tone="warn" className="ml-1">check</Badge> : null;
  const sections = [...new Set(cats.map((c) => c.section))];
  const done = d.status === 'posted' || d.status === 'duplicate';
  return (
    <>
      <PageHeader title={d.file_name} description={`Status: ${String(d.status).replace('_', ' ')}${d.extraction_model ? ` · read by ${d.extraction_model}` : ''}`}
        actions={d.storage_path || d.duplicate_of ? <a className="text-sm text-electric" href={`/profit/receipts/${id}/file`} target="_blank" rel="noreferrer">Open original</a> : undefined} />
      <Flash sp={sp} />
      {d.status === 'duplicate' && <Notice tone="warn">This exact file was uploaded before. <a className="underline" href={`/profit/receipts/${d.duplicate_of}`}>Open the first upload</a>.</Notice>}
      {d.extraction_error && <Notice tone="warn">Automatic reading failed: {d.extraction_error}. Enter the details below.</Notice>}
      {x && <Notice tone="info">Values below were read from the document and may be wrong. Fields marked “check” were uncertain. {x.notes ?? ''}</Notice>}
      {dups.length > 0 && <Notice tone="bad"><strong>Possible duplicate.</strong> Already recorded: {dups.map((t) => <a key={t.id} className="mr-2 underline" href={`/profit/transactions/${t.id}`}>{t.number} ({t.date}, {t.party ?? 'no vendor'}, {formatMinor(t.total, cur)})</a>)}</Notice>}
      {x && x.line_items.length > 0 && (
        <Section title="Lines on the document"><ul className="p-5 text-sm">{x.line_items.map((l, i) => <li key={i}>{l.description} {l.quantity ? `× ${l.quantity}` : ''} {l.amount ?? ''}</li>)}</ul></Section>
      )}
      {!done && (
        <Section title="Confirm and record" description="Nothing is recorded until you press Record. You can also save it for someone else to approve.">
          <form action={postReceipt} className="grid gap-3 p-5 md:grid-cols-4">
            <input type="hidden" name="documentId" value={id} />
            <Label>Date{unsure('invoice_date')}<Input type="date" name="date" defaultValue={x?.invoice_date ?? staff.today} required /></Label>
            <Label>Category{unsure('suggested_category')}<Select name="categoryId" defaultValue={cat?.id} required>{sections.map((s) => <optgroup key={s} label={s}>{cats.filter((c) => c.section === s).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}</Select></Label>
            <Label>Vendor<Select name="vendorId" defaultValue={vendorMatch?.id ?? ''}><option value="">New vendor (name on the right)</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Label>
            <Label>New vendor name{unsure('vendor_name')}<Input name="vendorName" defaultValue={vendorMatch ? '' : x?.vendor_name ?? ''} /></Label>
            <Label>Amount before tax{unsure('subtotal')}<Input name="amount" defaultValue={x?.subtotal ?? x?.total ?? ''} inputMode="decimal" required /></Label>
            <Label>Tax{unsure('tax')}<Input name="tax" defaultValue={x?.subtotal ? x?.tax ?? '' : ''} inputMode="decimal" /></Label>
            <Label>Currency{unsure('currency')}<Input name="currency" defaultValue={x?.currency ?? cur} maxLength={3} /></Label>
            <Label hint={`If not ${cur}: 1 unit in ${cur}`}>Exchange rate<Input name="fxRate" inputMode="decimal" /></Label>
            <Label>Invoice number{unsure('invoice_number')}<Input name="reference" defaultValue={x?.invoice_number ?? ''} /></Label>
            <Label>Payment reference<Input name="paymentReference" defaultValue={x?.payment_reference ?? ''} /></Label>
            <Label>Payment status<Select name="paymentStatus" defaultValue={x?.paid === 'unpaid' ? 'unpaid' : 'paid'}><option value="paid">Paid</option><option value="unpaid">Not paid yet</option><option value="partial">Partly paid</option></Select></Label>
            <Label>Paid from<Select name="moneyAccountId"><AccountOptions accounts={accounts} /></Select></Label>
            <Label hint="Only for partly paid">Amount paid now<Input name="paidNow" inputMode="decimal" /></Label>
            <Label>Due date<Input type="date" name="dueDate" /></Label>
            <label className="flex items-center gap-2 self-end pb-2 text-xs text-muted"><input type="checkbox" name="taxRecoverable" /> Tax is recoverable</label>
            <Label>Description<Input name="description" defaultValue={x?.line_items[0]?.description ?? ''} /></Label>
            <Label className="md:col-span-4">Notes<Input name="notes" /></Label>
            <div className="flex gap-2 md:col-span-4"><Button>Record expense</Button><Button variant="outline" name="pending" value="1">Save for approval</Button></div>
            {x?.total && <p className="text-xs text-muted md:col-span-4">Document total as printed: {x.currency ?? ''} {x.total}. Check that amount + tax matches it.</p>}
          </form>
        </Section>
      )}
      {d.transaction_id && <Notice tone="ok">Recorded as <a className="underline" href={`/profit/transactions/${d.transaction_id}`}>this transaction</a>.</Notice>}
    </>
  );
}

import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { journalFor } from '@/modules/profit/queries';
import { formatMinor, toMinor } from '@/modules/profit/money';
import { Card, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, KIND_LABEL, Money, Section, StatusBadge } from '@/components/profit/ui';
import { VoidForm } from '../../void-form';

export const metadata = { title: 'Transaction' };

export default async function TransactionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const data = await asUser(staff.userId, async (tx) => {
    const [t] = await tx`select t.*, p.name as party, c.name as category, a.name as money_account, ta.name as to_account, r.number as related_number
                         from profit.transactions t left join profit.parties p on p.id = t.party_id left join profit.categories c on c.id = t.category_id
                         left join profit.accounts a on a.id = t.money_account_id left join profit.accounts ta on ta.id = t.to_account_id
                         left join profit.transactions r on r.id = t.related_transaction_id where t.id = ${id} and t.brand_id = ${staff.brand.id}`;
    if (!t) return null;
    const lines = await tx`select l.*, coalesce(pr.name, c.name, l.description) as name from profit.transaction_lines l left join profit.products pr on pr.id = l.product_id
                           left join profit.categories c on c.id = l.category_id where l.transaction_id = ${id} order by line_no`;
    const allocs = await tx`select a.amount_minor, d.number, d.id from profit.allocations a join profit.transactions d on d.id = a.document_id where a.payment_id = ${id}
                            union all select a.amount_minor, p.number, p.id from profit.allocations a join profit.transactions p on p.id = a.payment_id where a.document_id = ${id}`;
    const docs = await tx`select id, file_name, status from profit.documents where transaction_id = ${id}`;
    return { t, lines, allocs, docs, journal: await journalFor(tx, staff.brand.id, id) };
  });
  if (!data) notFound();
  const { t } = data;
  const fields: [string, React.ReactNode][] = [
    ['Date', String(t.txn_date instanceof Date ? t.txn_date.toISOString() : t.txn_date).slice(0, 10)], ['Party', t.party], ['Category', t.category], ['Account', t.money_account], ['To account', t.to_account],
    ['Channel', t.channel], ['Invoice / receipt no.', t.reference], ['Payment reference', t.payment_reference], ['Shopify order', t.external_order_ref], ['Related sale', t.related_number],
    ['Original amount', t.currency !== cur && t.original_total_minor !== null ? `${formatMinor(toMinor(t.original_total_minor), t.currency)} at ${t.fx_rate}` : null],
    ['Due date', t.due_date ? String(t.due_date instanceof Date ? t.due_date.toISOString() : t.due_date).slice(0, 10) : null], ['Source', t.source_system], ['Notes', t.notes], ['Voided because', t.void_reason],
  ];
  return (
    <>
      <PageHeader title={`${KIND_LABEL[t.kind]} ${t.number}`} description={`Recorded ${new Date(t.created_at).toLocaleString('en-GB', { timeZone: staff.brand.timezone })}`}
        actions={t.status === 'posted' ? <VoidForm id={t.id} back={`/profit/transactions/${t.id}`} /> : undefined} />
      <Flash sp={sp} />
      <div className="mb-6 grid gap-6 lg:grid-cols-[1fr_1.3fr]">
        <Card className="p-5 text-sm">
          <div className="mb-3 flex items-center gap-2"><span className="text-2xl font-extrabold"><Money v={toMinor(t.total_minor)} cur={cur} /></span><StatusBadge status={t.status} />{t.kind === 'sale' && <StatusBadge status={t.cost_status} />}</div>
          <dl className="grid grid-cols-[150px_1fr] gap-y-1.5">{fields.filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>
          {data.allocs.length > 0 && <p className="mt-3 text-xs text-muted">Linked: {data.allocs.map((a) => <a key={a.id} className="mr-2 text-electric" href={`/profit/transactions/${a.id}`}>{a.number} ({formatMinor(toMinor(a.amount_minor), cur)})</a>)}</p>}
          {data.docs.length > 0 && <p className="mt-3 text-xs">Receipts: {data.docs.map((d) => <a key={d.id} className="mr-2 text-electric" href={`/profit/receipts/${d.id}/file`}>{d.file_name}</a>)}</p>}
        </Card>
        {data.lines.length > 0 && (
          <Section title="Lines">
            <Table><thead><tr><Th>Item</Th><Th className="text-right">Qty</Th><Th className="text-right">Amount</Th><Th className="text-right">Tax</Th><Th className="text-right">Unit cost (snapshot)</Th><Th>Condition</Th></tr></thead>
              <tbody>{data.lines.map((l) => <tr key={l.id}><Td>{l.name ?? 'Item'}</Td><Td className="text-right">{Number(l.quantity)}</Td><Td className="text-right"><Money v={toMinor(l.amount_minor)} cur={cur} /></Td><Td className="text-right"><Money v={toMinor(l.tax_minor)} cur={cur} /></Td>
                <Td className="text-right">{['sale', 'return', 'stock_loss'].includes(t.kind) ? (l.unit_cost_minor === null ? <span className="text-warn">Missing</span> : <Money v={toMinor(l.unit_cost_minor)} cur={cur} />) : ''}</Td><Td>{l.condition ?? ''}</Td></tr>)}</tbody></Table>
          </Section>
        )}
      </div>
      <Section title="Accounting entries" description="How this was recorded in the books (for your accountant). Reversals are shown, never deleted.">
        <Table><thead><tr><Th>Entry</Th><Th>Date</Th><Th>Account</Th><Th className="text-right">Debit</Th><Th className="text-right">Credit</Th></tr></thead>
          <tbody>{data.journal.map((j, i) => <tr key={i} className={j.reversal ? 'bg-canvas' : ''}><Td>#{j.entry}{j.reversal ? ' (reversal)' : ''}</Td><Td>{j.date}</Td><Td>{j.code} {j.account}</Td><Td className="text-right">{j.debit ? <Money v={j.debit} cur={cur} /> : ''}</Td><Td className="text-right">{j.credit ? <Money v={j.credit} cur={cur} /> : ''}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

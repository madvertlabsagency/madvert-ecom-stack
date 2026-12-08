import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { categories, moneyAccounts, parties, products, transactions } from '@/modules/profit/queries';
import { vendorBalances, vendorStatement } from '@/modules/profit/reports';
import { Card, Empty, LinkButton, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, KIND_LABEL, Money, Section, StatusBadge } from '@/components/profit/ui';
import { ExpenseForm } from '../../expense-form';

export const metadata = { title: 'Vendor' };

export default async function VendorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const data = await asUser(staff.userId, async (tx) => {
    const [p] = await tx`select * from profit.parties where id = ${id} and brand_id = ${staff.brand.id} and kind = 'vendor'`;
    if (!p) return null;
    return { p, bal: (await vendorBalances(tx, staff.brand.id)).find((v) => v.id === id)!, statement: await vendorStatement(tx, staff.brand.id, id),
      txns: await transactions(tx, staff.brand.id, { partyId: id }), accounts: await moneyAccounts(tx, staff.brand.id), vendors: await parties(tx, staff.brand.id, 'vendor'),
      cats: await categories(tx, staff.brand.id), prods: await products(tx, staff.brand.id, staff.today) };
  });
  if (!data) notFound();
  const { p, bal, statement, txns } = data;
  return (
    <>
      <PageHeader title={p.name} description={[p.contact_name, p.phone, p.email, p.payment_terms_days !== null ? `Terms: ${p.payment_terms_days} days` : null].filter(Boolean).join(' · ') || 'No contact details'}
        actions={<><LinkButton size="sm" variant="outline" href={`/profit/export/vendor-statement?vendor=${id}&format=pdf`}>Download statement (PDF)</LinkButton>
          <LinkButton size="sm" variant="outline" href={`/profit/export/vendor-statement?vendor=${id}&format=xlsx`}>Excel</LinkButton>
          <LinkButton size="sm" variant="accent" href={`/profit/owe?vendor=${id}#pay`}>Pay Supplier</LinkButton></>} />
      <Flash sp={sp} />
      <div className="mb-6 grid gap-3 sm:grid-cols-5">
        {[['Purchased', bal.purchased], ['Paid', bal.paid], ['Still owed', bal.outstanding], ['Advance with them', bal.advances]].map(([l, v]) => (
          <Card key={l as string} className="p-4"><p className="text-xs font-semibold text-muted">{l}</p><p className="mt-1 text-lg font-extrabold"><Money v={v as number} cur={cur} /></p></Card>
        ))}
        <Card className="p-4"><p className="text-xs font-semibold text-muted">Next payment due</p><p className="mt-1 text-lg font-extrabold">{bal.nextDue ?? '–'}</p></Card>
      </div>
      <Section title="Supplier ledger" description="Every bill and payment with the running balance owed.">
        {statement.length === 0 ? <Empty title="No bills or payments yet" /> : (
          <Table><thead><tr><Th>Date</Th><Th>No.</Th><Th>Description</Th><Th className="text-right">Billed</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance owed</Th></tr></thead>
            <tbody>{statement.map((r, i) => <tr key={i}><Td>{r.date}</Td><Td>{r.number}</Td><Td>{r.description}</Td><Td className="text-right">{r.billed ? <Money v={r.billed} cur={cur} /> : ''}</Td><Td className="text-right">{r.paid ? <Money v={r.paid} cur={cur} /> : ''}</Td><Td className="text-right font-semibold"><Money v={r.balance} cur={cur} /></Td></tr>)}</tbody></Table>
        )}
      </Section>
      <Section title="All transactions with this vendor">
        {txns.length === 0 ? <Empty title="None yet" /> : (
          <Table><thead><tr><Th>Date</Th><Th>No.</Th><Th>Type</Th><Th>Invoice / ref</Th><Th>Paid from</Th><Th className="text-right">Amount</Th><Th className="text-right">Unpaid</Th><Th>Status</Th></tr></thead>
            <tbody>{txns.map((t) => <tr key={t.id}><Td>{t.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${t.id}`}>{t.number}</a></Td><Td>{KIND_LABEL[t.kind]}</Td><Td>{t.reference ?? ''}</Td><Td>{t.moneyAccount ?? ''}</Td><Td className="text-right"><Money v={t.total} cur={cur} /></Td><Td className="text-right">{t.outstanding ? <Money v={t.outstanding} cur={cur} /> : '–'}</Td><Td><StatusBadge status={t.status} /></Td></tr>)}</tbody></Table>
        )}
      </Section>
      <ExpenseForm cur={cur} today={staff.today} accounts={data.accounts} vendors={data.vendors} cats={data.cats} sections={[...new Set(data.cats.map((c) => c.section))]} prods={data.prods} back={`/profit/vendors/${id}`} title="Record a bill or purchase from this vendor" vendorId={id} />
    </>
  );
}

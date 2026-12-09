import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { resolvePeriod } from '@/modules/profit/periods';
import { transactions } from '@/modules/profit/queries';
import { Empty, Input, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, KIND_LABEL, Money, PeriodPicker, Section, StatusBadge } from '@/components/profit/ui';

export const metadata = { title: 'All transactions' };

export default async function Transactions({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const period = resolvePeriod({ preset: sp.preset ?? (sp.q ? 'all' : 'month'), from: sp.from, to: sp.to }, staff.brand.timezone, staff.settings.fiscal_year_start_month);
  const rows = await asUser(staff.userId, (tx) => transactions(tx, staff.brand.id, { from: period.from, to: period.to, q: sp.q || undefined, kinds: sp.kind ? [sp.kind] : undefined, limit: 500 }));
  return (
    <>
      <PageHeader title="All transactions" description="Every recorded business transaction. Posted transactions are never edited or deleted; corrections are reversals and stay visible." />
      <Flash sp={sp} />
      <Section title={`${rows.length} transactions`}>
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <PeriodPicker period={period} action="/profit/transactions" extra={sp.q ? { q: sp.q } : undefined} />
          <form action="/profit/transactions" className="flex gap-2"><input type="hidden" name="preset" value="all" /><Input name="q" defaultValue={sp.q ?? ''} placeholder="Search" className="h-8 w-56 text-xs" /></form>
        </div>
        {rows.length === 0 ? <Empty title="No transactions match" /> : (
          <Table><thead><tr><Th>Date</Th><Th>No.</Th><Th>Type</Th><Th>Party</Th><Th>Category / account</Th><Th>Reference</Th><Th>Source</Th><Th className="text-right">Amount</Th><Th>Status</Th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className={r.status === 'void' ? 'opacity-60' : ''}><Td>{r.date}</Td><Td><a className="text-electric" href={`/profit/transactions/${r.id}`}>{r.number}</a></Td><Td>{KIND_LABEL[r.kind]}</Td><Td>{r.party ?? ''}</Td>
                <Td>{r.category ?? r.moneyAccount ?? ''}</Td><Td>{r.reference ?? r.orderRef ?? ''}</Td><Td className="text-xs">{r.source}</Td><Td className="text-right"><Money v={r.total} cur={cur} /></Td><Td><StatusBadge status={r.status} /></Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
    </>
  );
}

import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { drilldown } from '@/modules/profit/reports';
import { Empty, PageHeader, Table, Td, Th } from '@/components/ui';
import { Money, Section } from '@/components/profit/ui';

export const metadata = { title: 'Supporting records' };
const GROUP: Record<string, string> = { money: 'Bank, cash and wallets', revenue: 'Sales and shipping income', contra_revenue: 'Discounts, returns and refunds', cogs: 'Product costs',
  variable_cost: 'Advertising, courier, packaging, fees and losses', operating_expense: 'Overheads', inventory: 'Inventory', capital: 'Owner capital', drawings: 'Owner withdrawals' };

export default async function Ledger({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const cur = staff.settings.reporting_currency;
  const valid = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
  const from = valid(sp.from) ?? staff.today.slice(0, 8) + '01', to = valid(sp.to) ?? staff.today;
  const account = sp.account && /^[0-9a-f-]{36}$/.test(sp.account) ? sp.account : undefined;
  let rows = await asUser(staff.userId, (tx) => drilldown(tx, staff.brand.id, { accountId: account, group: account ? undefined : (sp.group ?? 'money'), from, to }));
  if (sp.dir === 'in') rows = rows.filter((r) => r.debit > 0);
  if (sp.dir === 'out') rows = rows.filter((r) => r.credit > 0);
  const net = rows.reduce((s, r) => s + r.debit - r.credit, 0);
  return (
    <>
      <PageHeader title={account ? 'Account history' : `Supporting records: ${GROUP[sp.group ?? 'money'] ?? sp.group}`} description={`${from} to ${to}. Every line comes from a posted transaction; open it to see the full record.${sp.group === 'money' ? ' Transfers between your own accounts appear on both sides here but are excluded from Money In and Money Out.' : ''}`} />
      <Section title={`${rows.length} lines`} action={<span className="text-sm">Net debit: <strong><Money v={net} cur={cur} /></strong></span>}>
        {rows.length === 0 ? <Empty title="No records" /> : (
          <Table><thead><tr><Th>Date</Th><Th>Transaction</Th><Th>Description</Th><Th>Account</Th><Th>Party / product / category</Th><Th className="text-right">Debit</Th><Th className="text-right">Credit</Th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><Td>{r.date}</Td><Td>{r.transactionId ? <a className="text-electric" href={`/profit/transactions/${r.transactionId}`}>{r.number}</a> : `#${r.entry}`}</Td><Td>{r.description}</Td><Td>{r.account}</Td>
              <Td className="text-xs">{[r.party, r.product, r.category].filter(Boolean).join(' · ')}</Td><Td className="text-right">{r.debit ? <Money v={r.debit} cur={cur} /> : ''}</Td><Td className="text-right">{r.credit ? <Money v={r.credit} cur={cur} /> : ''}</Td></tr>)}</tbody></Table>
        )}
      </Section>
    </>
  );
}

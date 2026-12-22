import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { Button, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Section, StatusBadge, label } from '@/components/supply/ui';
import { sendToProfitAction, refreshFinanceAction } from '../actions';

export const metadata = { title: 'Finance requests' };
export default async function Finance({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => ({
    rows: await tx`select r.id, r.kind, r.status, r.amount_minor, r.currency, r.occurred_on::text d, r.payload, r.error, r.profit_transaction_id, s.name supplier, t.number as profit_number
      from supply.finance_requests r left join supply.suppliers s on s.id = r.supplier_id left join profit.transactions t on t.id = r.profit_transaction_id where r.brand_id = ${staff.brand.id} order by r.status <> 'pending', r.created_at desc limit 200`,
    profit: (await tx`select 1 from profit.brand_settings where brand_id = ${staff.brand.id}`).length > 0,
    cats: await tx`select id, name from profit.categories where brand_id = ${staff.brand.id} and treatment = 'expense' and not is_archived order by section, name`.catch(() => []),
  }));
  return (
    <>
      <PageHeader title="Finance requests to Madvert Profit" description="Supply never writes the books. It prepares requests (contract supply.finance.v1); a finance user sends them, and Madvert Profit records them through its own rules. Payments are only ever recorded in Profit." actions={<form action={refreshFinanceAction}><Button size="sm" variant="outline">Refresh from Profit</Button></form>} />
      <Flash sp={sp} />
      {!d.profit && <Notice tone="warn">Madvert Profit is not set up for this brand, so requests wait here. <a className="underline" href="/profit/setup">Set up Profit</a>.</Notice>}
      <Section title="Requests">
        <Table><thead><tr><Th>Type</Th><Th>Source</Th><Th>Supplier</Th><Th>Date</Th><Th className="text-right">Amount</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>{d.rows.map((r) => <tr key={r.id}><Td>{label(r.kind)}</Td><Td className="text-xs">{r.payload.grn_number ?? r.payload.po_number ?? r.payload.number}{r.payload.sku ? ` · ${r.payload.sku}` : ''}</Td><Td>{r.supplier ?? '—'}</Td><Td>{r.d}</Td>
            <Td className="text-right"><Money v={Number(r.amount_minor)} cur={r.currency} /></Td><Td><StatusBadge s={r.status} />{r.profit_number && <div className="text-[11px]"><a className="text-electric" href={`/profit/transactions/${r.profit_transaction_id}`}>{r.profit_number} in Profit</a></div>}</Td>
            <Td>{r.status === 'pending' && d.profit && staff.caps.finance && <form action={sendToProfitAction} className="flex flex-wrap items-center gap-1"><input type="hidden" name="id" value={r.id} />
              {r.kind === 'production_cost' && <><Select name="categoryId" className="h-8 w-44 text-xs"><option value="">Expense category of labour…</option>{d.cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                <label className="text-[11px]"><input type="checkbox" name="alreadyInInventory" /> already booked to stock</label></>}
              <Button size="sm">{r.kind === 'goods_received' ? 'Send as bill' : r.kind === 'write_off' ? 'Post write-off' : 'Send'}</Button></form>}</Td></tr>)}</tbody></Table>
      </Section>
      <Notice tone="info">Goods received become a supplier bill awaiting approval in Profit. Approved write-offs post Dr write-offs / Cr inventory at the verified lot cost. Production labour and processing move from the expense category they were booked in into inventory. Purchase commitments are information only: a PO is never a payment.</Notice>
    </>
  );
}

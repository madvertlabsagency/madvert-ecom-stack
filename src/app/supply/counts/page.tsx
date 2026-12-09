import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { warehousesList } from '@/modules/supply/lookups';
import { Button, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section, StatusBadge } from '@/components/supply/ui';
import { startCountAction } from '../actions';

export const metadata = { title: 'Physical stock counts' };
export default async function Counts({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => ({
    whs: await warehousesList(tx, staff.brand.id),
    list: await tx`select c.id, c.number, c.status, c.created_at, w.code, (select count(*) from supply.stock_count_lines l where l.count_id = c.id)::int as lines,
      (select count(*) from supply.stock_count_lines l where l.count_id = c.id and l.counted_qty is not null and l.counted_qty <> l.expected_qty)::int as diffs from supply.stock_counts c join supply.warehouses w on w.id = c.warehouse_id where c.brand_id = ${staff.brand.id} order by c.created_at desc`,
  }));
  return (
    <>
      <PageHeader title="Physical stock counts" description="Start a count, enter what is on the shelf, then a manager approves. Every difference is adjusted with a reason; if stock moves during the count, the line must be recounted." />
      <Flash sp={sp} />
      <Section title="Start a count"><form action={startCountAction} className="flex items-end gap-3 p-5"><Label>Warehouse<Select name="warehouseId">{d.whs.filter((w) => w.status === 'active').map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select></Label><Button disabled={!staff.caps.operate}>Start count sheet</Button></form></Section>
      <Section title="Counts"><Table><thead><tr><Th>Count</Th><Th>Warehouse</Th><Th>Started</Th><Th className="text-right">Lines</Th><Th className="text-right">Differences</Th><Th>Status</Th></tr></thead>
        <tbody>{d.list.map((c) => <tr key={c.id}><Td><a className="text-electric" href={`/supply/counts/${c.id}`}>{c.number}</a></Td><Td>{c.code}</Td><Td className="text-xs">{new Date(c.created_at).toLocaleDateString('en-PK')}</Td><Td className="text-right">{c.lines}</Td><Td className="text-right">{c.diffs}</Td><Td><StatusBadge s={c.status} /></Td></tr>)}</tbody></Table></Section>
    </>
  );
}

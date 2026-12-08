import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { Card, Empty, Input, PageHeader, Table, Td, Th, Button } from '@/components/ui';
import { fmtDate } from '@/lib/utils';

export const metadata = { title: 'Audit logs' };

export default async function Audit({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const action = sp.action?.trim() ? `%${sp.action.trim()}%` : null;
  const page = Math.max(Number(sp.page ?? 1) || 1, 1);
  const rows = await asUser(staff.userId, (tx) => tx`
    select a.*, p.email from core.audit_logs a left join core.profiles p on p.id = a.actor_user_id
     where (a.brand_id = ${staff.brand.id} or (a.brand_id is null and a.organization_id = ${staff.brand.organization_id}))
       and (${action}::text is null or a.action ilike ${action})
     order by a.created_at desc limit 100 offset ${(page - 1) * 100}`);
  return (
    <>
      <PageHeader title="Audit logs" description="Append-only record of staff and system actions (status corrections, connections, settings, imports, messages, failed customer lookups). Admins only." />
      <form className="mb-3 flex gap-2"><Input name="action" defaultValue={sp.action} placeholder="Filter by action, e.g. shipment." className="w-72" /><Button size="sm" variant="outline">Filter</Button></form>
      <Card>{rows.length === 0 ? <Empty title="No entries" /> : (
        <Table><thead><tr><Th>When</Th><Th>Actor</Th><Th>Action</Th><Th>Entity</Th><Th>Details</Th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}><Td className="whitespace-nowrap text-xs">{fmtDate(r.created_at, staff.brand.timezone)}</Td><Td className="text-xs">{r.email ?? r.actor_kind}</Td>
            <Td className="font-mono text-xs">{r.action}</Td><Td className="text-xs">{r.entity_type ? `${r.entity_type} ${String(r.entity_id ?? '').slice(0, 8)}` : '—'}</Td>
            <Td className="max-w-md truncate font-mono text-[11px]">{JSON.stringify(r.details)}</Td></tr>)}</tbody></Table>)}</Card>
      <div className="mt-3 flex gap-2">{page > 1 && <a className="text-sm underline" href={`?action=${sp.action ?? ''}&page=${page - 1}`}>Newer</a>}{rows.length === 100 && <a className="text-sm underline" href={`?action=${sp.action ?? ''}&page=${page + 1}`}>Older</a>}</div>
    </>
  );
}

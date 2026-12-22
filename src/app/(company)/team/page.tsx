import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { Badge, Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { addMember, removeMember } from '@/app/(admin)/brand-actions';

export const metadata = { title: 'Team and permissions' };
const MATRIX: [string, string][] = [
  ['owner', 'Everything, including adding owners'], ['admin', 'Everything except owners: integrations, templates, settings, team'],
  ['operations', 'Shipments, events, imports, exceptions, status mappings'], ['finance', 'COD reconciliation and settlement imports'],
  ['support', 'Read all, resolve exceptions, share tracking links, retry messages'], ['viewer', 'Read-only'],
];

export default async function Team({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const members = await asUser(staff.userId, (tx) => tx`select m.user_id, m.role, p.email, p.full_name from core.organization_members m join core.profiles p on p.id = m.user_id
                                                         where m.organization_id = ${staff.brand.organization_id} order by m.role, p.email`);
  return (
    <>
      <PageHeader title="Team and permissions" description={`Members of ${staff.brand.organization_name}. Permissions are enforced on the server and again by row level security in the database.`} />
      {sp.ok && <Notice tone="ok">{sp.ok}</Notice>}{sp.err && <Notice tone="bad">{sp.err}</Notice>}
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card><Table><thead><tr><Th>Email</Th><Th>Role</Th><Th></Th></tr></thead>
          <tbody>{members.map((m) => <tr key={m.user_id}><Td>{m.email}{m.user_id === staff.userId && <Badge className="ml-2">You</Badge>}</Td><Td><Badge tone="info">{m.role}</Badge></Td>
            <Td>{m.role !== 'owner' && m.user_id !== staff.userId && <form action={removeMember}><input type="hidden" name="user_id" value={m.user_id} /><Button size="sm" variant="ghost">Remove</Button></form>}</Td></tr>)}</tbody></Table></Card>
        <div className="grid content-start gap-4">
          <Card><CardHeader title="Add a member" description="Invite the person in Supabase Auth (signups are disabled), then add them here after their first sign-in." />
            <CardBody><form action={addMember} className="grid gap-3"><Label>Email<Input name="email" type="email" required /></Label>
              <Label>Role<Select name="role" defaultValue="operations">{MATRIX.map(([r]) => <option key={r} value={r}>{r}</option>)}</Select></Label><Button size="sm">Add</Button></form></CardBody></Card>
          <Card><CardHeader title="Roles" /><CardBody className="grid gap-2 text-xs">{MATRIX.map(([r, d]) => <p key={r}><b>{r}</b>: {d}</p>)}</CardBody></Card>
        </div>
      </div>
    </>
  );
}

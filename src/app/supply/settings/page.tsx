import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { ConfirmButton } from '@/components/admin/client';
import { Flash, Section, label } from '@/components/supply/ui';
import { grantRoleAction, resetDemoAction } from '../actions';

export const metadata = { title: 'Settings' };
const ROLES = ['procurement_manager', 'warehouse_manager', 'warehouse_operator', 'production_manager', 'quality_controller', 'finance_reviewer', 'analyst'];
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => ({
    grants: await tx`select g.role, p.email, g.warehouse_ids from supply.role_grants g join core.profiles p on p.id = g.user_id where g.brand_id = ${staff.brand.id} order by p.email`,
    store: (await tx`select shop_domain, status from core.stores where brand_id = ${staff.brand.id} limit 1`)[0] ?? null,
  }));
  return (
    <>
      <PageHeader title="Supply settings" description="Advanced options live here so the everyday screens stay simple." />
      <Flash sp={sp} />
      <Section title="Permissions" description="Owners and admins can do everything. Operations staff can operate, procure and produce. Finance staff can send requests to Profit. Grant extra Supply roles below; approvals (POs, write-offs, production, counts) stay with owners and admins.">
        <Table><thead><tr><Th>Person</Th><Th>Supply role</Th><Th>Warehouses</Th></tr></thead><tbody>{d.grants.map((g, i) => <tr key={i}><Td>{g.email}</Td><Td>{label(g.role)}</Td><Td>{g.warehouse_ids ? `${g.warehouse_ids.length} selected` : 'All'}</Td></tr>)}</tbody></Table>
        <form action={grantRoleAction} className="flex flex-wrap items-end gap-3 border-t border-line p-5">
          <Label>Team member email<Input name="email" type="email" required /></Label>
          <Label>Role<Select name="role">{ROLES.map((r) => <option key={r} value={r}>{label(r)}</option>)}</Select></Label>
          <Button disabled={!staff.caps.configure}>Grant role</Button>
        </form>
      </Section>
      <Section title="Integrations" description="Connections are shared across Madvert ERP: Shopify is connected once (in Logistics) and reused.">
        <div className="grid gap-2 p-5 text-sm">
          <p><b>Shopify</b>: {d.store ? `${d.store.shop_domain} (${d.store.status})` : 'not connected for this brand'}. Supply inventory sync is <b>off</b>: it has not been built or tested yet, so nothing is pushed to Shopify. Mapping fields for variants and locations exist on items and warehouses.</p>
          <p><b>Madvert Profit</b>: connected in the same database. See <a className="text-electric" href="/supply/finance">Finance requests</a>.</p>
          <p><b>Madvert Track</b>: same app; returned-goods intake from RTO events is planned (needs physical receipt and inspection before restocking).</p>
          <p><b>AI Supply Manager</b>: not built yet. Every Supply function works without AI.</p>
        </div>
      </Section>
      {staff.settings.is_demo ? <Section title="Demo workspace" description="Deletes every Supply record in this demo brand and loads the sample data again. Only possible in a demo brand.">
        <form action={resetDemoAction} className="p-5"><ConfirmButton message="Reset all demo Supply data?">Reset demo data</ConfirmButton></form>
      </Section> : <Notice tone="info">This is a live brand. Demo data can never be loaded here; create the separate demo workspace from <a className="underline" href="/supply/setup">Setup</a>.</Notice>}
    </>
  );
}

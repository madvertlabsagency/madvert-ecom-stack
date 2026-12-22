import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { ConfirmButton } from '@/components/admin/client';
import { Flash, Section, label } from '@/components/supply/ui';
import { grantRoleAction, kitAction, orderStockAction, resetDemoAction } from '../actions';

export const metadata = { title: 'Settings' };
const ROLES = ['procurement_manager', 'warehouse_manager', 'warehouse_operator', 'production_manager', 'quality_controller', 'finance_reviewer', 'analyst'];
export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => ({
    grants: await tx`select g.role, p.email, g.warehouse_ids from supply.role_grants g join core.profiles p on p.id = g.user_id where g.brand_id = ${staff.brand.id} order by p.email`,
    store: (await tx`select shop_domain, status from core.stores where brand_id = ${staff.brand.id} limit 1`)[0] ?? null,
    orders: (await tx`select orders_from, orders_checked_at, orders_review from supply.settings where brand_id = ${staff.brand.id}`)[0]!,
    goods: await tx`select id, sku, name, kind from supply.items where brand_id = ${staff.brand.id} and is_active and kind in ('finished_good', 'bundle') order by sku`,
    kits: await tx`select b.item_id as bundle, c.item_id as part, c.qty_per_output::float8 as qty from supply.boms b join supply.bom_components c on c.bom_id = b.id where b.brand_id = ${staff.brand.id} and b.kind = 'kit' and b.status = 'active'`,
  }));
  const when = (v: unknown) => new Date(v as string).toLocaleString('en-PK', { timeZone: staff.brand.timezone, dateStyle: 'medium', timeStyle: 'short' });
  const review = d.orders.orders_review as { order: string; why: string }[];
  const parts = d.goods.filter((g) => g.kind === 'finished_good');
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
      <Section title="Stock from Shopify orders" description="A new order reserves its products here, dispatch takes them out, and a cancelled order puts them back. Shopify's own inventory is not changed. Returned parcels are never restocked automatically: check the goods, then add them.">
        <div className="grid gap-3 p-5 text-sm">
          <p>{d.orders.orders_from ? <><b>On</b> for orders placed from {when(d.orders.orders_from)}.{d.orders.orders_checked_at && ` Last checked ${when(d.orders.orders_checked_at)}.`}</> : <><b>Off</b>: orders do not change stock.</>}</p>
          {review.length > 0 && <Notice tone="warn"><b>Needs your attention</b><ul className="mt-1 list-disc pl-5">{review.map((r) => <li key={r.order}>{r.order}: {r.why}</li>)}</ul></Notice>}
          {!staff.settings.is_demo && <form action={orderStockAction} className="flex flex-wrap items-end gap-3">
            {d.orders.orders_from ? <input type="hidden" name="mode" value="off" /> : <><input type="hidden" name="mode" value="on" />
              <Label>Count orders placed from (empty = now)<Input name="from" type="datetime-local" step="1" /></Label></>}
            <Button variant={d.orders.orders_from ? 'outline' : undefined} disabled={!staff.caps.configure}>{d.orders.orders_from ? 'Turn off' : 'Turn on'}</Button>
          </form>}
        </div>
        {d.goods.filter((g) => g.kind === 'bundle').map((b) => <form key={b.id} action={kitAction} className="flex flex-wrap items-end gap-3 border-t border-line p-5">
          <input type="hidden" name="bundleId" value={b.id} />
          <p className="w-full text-sm"><b>{b.name}</b> contains</p>
          {parts.map((p) => <Label key={p.id}>{p.name}<Input name={`part:${p.id}`} type="number" min="0" step="1" defaultValue={d.kits.find((k) => k.bundle === b.id && k.part === p.id)?.qty ?? ''} /></Label>)}
          <Button variant="outline" disabled={!staff.caps.configure}>Save contents</Button>
        </form>)}
      </Section>
      <Section title="Integrations" description="Connections are shared across Madvert ERP: Shopify is connected once (in Logistics) and reused.">
        <div className="grid gap-2 p-5 text-sm">
          <p><b>Shopify</b>: {d.store ? `${d.store.shop_domain} (${d.store.status})` : 'not connected for this brand'}. Orders can take stock here (see above). Sending stock counts to Shopify is <b>not built</b>, so Shopify inventory is managed in Shopify.</p>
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

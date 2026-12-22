import { requireEngage, read } from '@/modules/engage/context';
import { loadFacts } from '@/modules/engage/queries';
import type { CustomerFacts } from '@/modules/engage/segments';
import { Button, Input, Label, LinkButton, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, LifecycleBadge, Money, MoneyNotice, Num, Risk, Section, Status } from '@/components/engage/ui';
import { createCustomerAction } from '../actions';

export const metadata = { title: 'Customers' };

const VIEWS: Record<string, { title: string; test: (c: CustomerFacts) => boolean }> = {
  all: { title: 'All customers', test: () => true },
  new: { title: 'New customers', test: (c) => c.lifecycle === 'new' },
  returning: { title: 'Returning customers', test: (c) => c.validOrders >= 2 },
  vip: { title: 'VIP customers', test: (c) => c.isVip },
  vip_lapsed: { title: 'VIP customers who have gone quiet', test: (c) => c.isVip && (c.lifecycle === 'at_risk' || c.lifecycle === 'inactive') },
  lapsed: { title: 'At-risk and inactive customers', test: (c) => c.lifecycle === 'at_risk' || c.lifecycle === 'inactive' },
  wholesale: { title: 'Wholesale customers', test: (c) => c.isWholesale },
  prospects: { title: 'Leads with no order yet', test: (c) => c.validOrders === 0 },
};
const SORTS: Record<string, (a: CustomerFacts, b: CustomerFacts) => number> = {
  recent: (a, b) => (a.daysSinceLastOrder ?? 1e9) - (b.daysSinceLastOrder ?? 1e9),
  revenue: (a, b) => b.revenueMinor - a.revenueMinor,
  orders: (a, b) => b.validOrders - a.validOrders,
  risk: (a, b) => (b.riskScore ?? -1) - (a.riskScore ?? -1),
  code: (a, b) => a.code.localeCompare(b.code),
};

export default async function List({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const view = sp.view && sp.view in VIEWS ? sp.view : 'all';
  const q = (sp.q ?? '').trim().toLowerCase();
  const sort = sp.sort && sp.sort in SORTS ? sp.sort : 'recent';
  const page = Math.max(1, Number(sp.page) || 1);
  const { facts, byOrder } = await read(staff, async (tx) => {
    const facts = await loadFacts(tx, staff.brand.id, staff.today, staff.settings.rules);
    let byOrder: string[] = [];
    if (q && /\d/.test(q)) {
      const norm = q.replace(/[^a-z0-9]/g, '');
      byOrder = (await tx`select l.customer_id as id from track.orders o join engage.order_links l on l.order_id = o.id where o.brand_id = ${staff.brand.id} and o.order_number_normalized = ${norm}
                          union select customer_id from engage.demo_orders where brand_id = ${staff.brand.id} and lower(regexp_replace(order_ref, '[^A-Za-z0-9]', '', 'g')) = ${norm}`).map((r) => r.id as string);
    }
    return { facts, byOrder };
  });
  const rows = facts.filter(VIEWS[view]!.test).filter((c) => !q || byOrder.includes(c.id) || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)
    || (c.city ?? '').toLowerCase().includes(q) || c.tags.includes(q)).sort(SORTS[sort]);
  const per = 100, shown = rows.slice((page - 1) * per, page * per);
  const qs = (o: Record<string, string | number>) => `/customers/list?${new URLSearchParams({ view, sort, ...(q ? { q } : {}), ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) })}`;
  return (
    <>
      <PageHeader title={VIEWS[view]!.title} description={`${rows.length} of ${facts.length} customers. Contact details are on each profile for roles allowed to see them.`}
        actions={<LinkButton href="/customers/export/customers?format=csv" size="sm" variant="outline">Export CSV (no contact details)</LinkButton>} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <form className="mb-4 flex flex-wrap items-end gap-2" action="/customers/list">
        <input type="hidden" name="view" value={view} />
        <div><Label>Search</Label><Input name="q" defaultValue={sp.q ?? ''} placeholder="Name, CU-code, city, tag or order #" className="w-72" /></div>
        <div><Label>Sort</Label><Select name="sort" defaultValue={sort}><option value="recent">Most recent order</option><option value="revenue">Lifetime revenue</option><option value="orders">Orders</option><option value="risk">Churn risk</option><option value="code">Code</option></Select></div>
        <Button size="sm">Apply</Button>
        <div className="ml-auto flex flex-wrap gap-1">{Object.entries(VIEWS).map(([k, v]) => <LinkButton key={k} href={`/customers/list?view=${k}`} size="sm" variant={k === view ? 'default' : 'outline'}>{v.title.replace(' customers', '').replace('Leads with no order yet', 'Leads')}</LinkButton>)}</div>
      </form>
      <Section title="Customers" description="Lifecycle and risk come from orders only; nothing is inferred about health or personal circumstances.">
        <Table>
          <thead><tr><Th>Customer</Th><Th>Stage</Th><Th>RFM</Th><Th className="text-right">Orders</Th><Th className="text-right">Revenue</Th><Th className="text-right">Last order</Th><Th>Risk</Th><Th>Consent</Th><Th>City</Th></tr></thead>
          <tbody>{shown.map((c) => (
            <tr key={c.id}>
              <Td><a href={`/customers/profile/${c.id}`} className="font-semibold hover:text-electric">{c.name}</a><div className="text-[11px] text-muted">{c.code} · {c.acquisitionSource}{c.isWholesale ? ' · wholesale' : ''}</div></Td>
              <Td><LifecycleBadge v={c.lifecycle} />{c.isVip && c.lifecycle !== 'vip' ? <span className="ml-1 text-[10px] font-bold text-electric">VIP</span> : null}</Td>
              <Td className="text-xs">{c.rfmSegment ?? '—'}{c.r ? <div className="text-[10px] text-muted">R{c.r} F{c.f} M{c.m}</div> : null}</Td>
              <Td className="text-right"><Num v={c.validOrders} /></Td>
              <Td className="text-right"><Money v={c.revenueMinor} cur={cur} hide={hide} /></Td>
              <Td className="text-right text-xs">{c.daysSinceLastOrder === null ? '—' : `${c.daysSinceLastOrder} d ago`}</Td>
              <Td><Risk v={c.riskScore} /></Td>
              <Td className="text-[11px]">Email <Status s={c.suppressed.email ? 'withdrawn' : c.consent.email} /><br />WhatsApp <Status s={c.suppressed.whatsapp ? 'withdrawn' : c.consent.whatsapp} /></Td>
              <Td className="text-xs">{c.city ?? '—'}</Td>
            </tr>
          ))}{shown.length === 0 && <tr><Td colSpan={9} className="py-8 text-center text-xs text-muted">No customers match.</Td></tr>}</tbody>
        </Table>
        {rows.length > per && <div className="flex justify-between px-5 py-3 text-xs">
          {page > 1 ? <a className="underline" href={qs({ page: page - 1 })}>Previous</a> : <span />}<span>Page {page} of {Math.ceil(rows.length / per)}</span>
          {page * per < rows.length ? <a className="underline" href={qs({ page: page + 1 })}>Next</a> : <span />}</div>}
      </Section>

      <Section id="new" title="Add a customer" description="For customers from offline sales, WhatsApp, Instagram, wholesale or a marketplace. Shopify customers are created by the sync. An email or phone that already belongs to a customer is refused, so no duplicate is created.">
        <form action={createCustomerAction} className="grid gap-3 p-5 md:grid-cols-4">
          <div><Label>Name</Label><Input name="name" required maxLength={160} /></div>
          <div><Label>Acquired from</Label><Select name="source" defaultValue="offline"><option value="offline">Offline sale</option><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="wholesale">Wholesale</option><option value="marketplace">Marketplace</option><option value="manual">Other</option></Select></div>
          <div><Label hint="optional">Email</Label><Input name="email" type="email" /></div>
          <div><Label hint="optional">Phone</Label><Input name="phone" placeholder="+92 3xx xxxxxxx" /></div>
          <div><Label>Language</Label><Select name="language" defaultValue=""><option value="">Not known</option><option value="en">English</option><option value="roman_ur">Roman Urdu</option><option value="ur">Urdu</option><option value="ar">Arabic</option><option value="other">Other</option></Select></div>
          <div><Label hint="optional">City</Label><Input name="city" /></div>
          <div><Label hint="2 letters">Country</Label><Input name="country" maxLength={2} defaultValue="PK" /></div>
          <div><Label hint="comma separated">Tags</Label><Input name="tags" /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="wholesale" /> Wholesale customer</label>
          <p className="text-xs text-muted md:col-span-3">Adding a contact detail does not give marketing consent. Record consent on the profile with the evidence of what the customer agreed to.</p>
          <div className="md:col-span-4"><Button disabled={!staff.caps.operate}>Add customer</Button></div>
        </form>
      </Section>
    </>
  );
}

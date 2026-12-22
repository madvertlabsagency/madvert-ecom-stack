import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { Badge, Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { addDomain, createBrand, createOrganization, updateBrand, verifyDomain } from '@/app/(admin)/brand-actions';

export const metadata = { title: 'Brand management' };

export default async function Brands({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireStaff();
  const { orgs, brand, domains } = await asUser(staff.userId, async (tx) => ({
    orgs: await tx`select id, name, core.org_role(id) as role from core.organizations order by name`,
    brand: staff.brand ? (await tx`select * from core.brands where id = ${staff.brand.id}`)[0] : null,
    domains: staff.brand ? await tx`select * from core.brand_domains where brand_id = ${staff.brand.id} order by created_at` : [],
  }));
  const manageable = orgs.filter((o) => ['owner', 'admin'].includes(o.role));
  return (
    <>
      <PageHeader title="Brand management" description="Organizations hold brands; each brand has its own store, couriers, templates, tracking page settings and analytics. Data never crosses brands." />
      {sp.ok && <Notice tone="ok">{sp.ok}</Notice>}{sp.err && <Notice tone="bad">{sp.err}</Notice>}
      {brand && (
        <Card className="mb-4">
          <CardHeader title={`${brand.name} details`} description="Shown on the customer tracking page and in messages." />
          <CardBody>
            <form action={updateBrand} className="grid gap-3 md:grid-cols-3">
              <Label>Brand name<Input name="name" defaultValue={brand.name} required /></Label>
              <Label>Currency<Input name="currency" defaultValue={brand.currency} maxLength={3} /></Label>
              <Label>Time zone<Input name="timezone" defaultValue={brand.timezone} /></Label>
              <Label hint="Customer tracking page on your storefront.">Tracking page URL<Input name="tracking_page_url" defaultValue={brand.tracking_page_url ?? ''} placeholder="https://earthlyelementals.pk/pages/tracking" /></Label>
              <Label>Storefront URL<Input name="storefront_url" defaultValue={brand.storefront_url ?? ''} /></Label>
              <Label>Support page URL<Input name="support_url" defaultValue={brand.support_url ?? ''} /></Label>
              <Label>Support email<Input name="support_email" defaultValue={brand.support_email ?? ''} /></Label>
              <Label>Support phone<Input name="support_phone" defaultValue={brand.support_phone ?? ''} /></Label>
              <Label>Support WhatsApp<Input name="support_whatsapp" defaultValue={brand.support_whatsapp ?? ''} /></Label>
              <Label>Return policy URL<Input name="return_policy_url" defaultValue={brand.return_policy_url ?? ''} /></Label>
              <Label>Shipping policy URL<Input name="shipping_policy_url" defaultValue={brand.shipping_policy_url ?? ''} /></Label>
              <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" name="show_powered_by" defaultChecked={brand.show_powered_by} /> Show “Powered by Madvert Track”</label>
              <div className="md:col-span-3"><Button size="sm">Save brand</Button></div>
            </form>
          </CardBody>
        </Card>
      )}
      {brand && (
        <Card className="mb-4">
          <CardHeader title="Domains" description="Verified domains resolve to this brand. Add a DNS TXT record _madvert-track.<domain> with the token, then verify." />
          <Table><thead><tr><Th>Hostname</Th><Th>Purpose</Th><Th>TXT token</Th><Th>Status</Th><Th></Th></tr></thead>
            <tbody>{domains.map((d) => <tr key={d.id}><Td className="font-mono text-xs">{d.hostname}</Td><Td>{d.purpose}</Td><Td className="font-mono text-[11px]">{d.purpose === 'myshopify' ? '—' : d.verification_token}</Td>
              <Td>{d.verified_at ? <Badge tone="ok">Verified</Badge> : d.purpose === 'myshopify' ? <Badge>Via Shopify</Badge> : <Badge tone="warn">Unverified</Badge>}</Td>
              <Td>{!d.verified_at && d.purpose !== 'myshopify' && <form action={verifyDomain}><input type="hidden" name="id" value={d.id} /><Button size="sm" variant="outline">Verify</Button></form>}</Td></tr>)}</tbody></Table>
          <CardBody><form action={addDomain} className="flex flex-wrap gap-2"><Input name="hostname" placeholder="earthlyelementals.pk" className="w-64" required /><Select name="purpose" className="w-40"><option value="storefront">Storefront</option><option value="tracking">Tracking</option></Select><Button size="sm" variant="outline">Add domain</Button></form></CardBody>
        </Card>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Create a brand" />
          <CardBody>
            {manageable.length === 0 ? <p className="text-sm text-muted">You need owner or admin access to an organization.</p> : (
              <form action={createBrand} className="grid gap-3 md:grid-cols-2">
                <Label>Organization<Select name="organization_id">{manageable.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Label>
                <Label>Brand name<Input name="name" placeholder="Earthly Elementals" required /></Label>
                <Label>Slug<Input name="slug" placeholder="earthly-elementals" required /></Label>
                <Label>Currency<Input name="currency" defaultValue="PKR" /></Label>
                <Label>Time zone<Input name="timezone" defaultValue="Asia/Karachi" /></Label>
                <div className="flex items-end"><Button size="sm">Create brand</Button></div>
              </form>)}
          </CardBody>
        </Card>
        {staff.isPlatformAdmin && (
          <Card>
            <CardHeader title="Create an organization" description="Platform administrators only." />
            <CardBody><form action={createOrganization} className="grid gap-3 md:grid-cols-2"><Label>Name<Input name="name" placeholder="Madvert Labs" required /></Label><Label>Slug<Input name="slug" placeholder="madvert-labs" required /></Label><div><Button size="sm">Create organization</Button></div></form></CardBody>
          </Card>)}
      </div>
    </>
  );
}

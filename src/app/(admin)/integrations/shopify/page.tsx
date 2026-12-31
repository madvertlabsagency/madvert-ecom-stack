import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { env } from '@/core/env';
import { Badge, Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { ConnBadge } from '@/components/admin/status-badge';
import { fmtDate } from '@/lib/utils';
import { addStore, setWriteback, startImport, testWriteback, verifyStoreAction } from './actions';

export const metadata = { title: 'Shopify connections' };
const TOPICS = ['orders/create', 'orders/updated', 'orders/cancelled', 'fulfillments/create', 'fulfillments/update', 'fulfillment_events/create', 'refunds/create', 'app/uninstalled'];

export default async function ShopifyPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const e = env();
  const { stores, hooks, logs, candidates } = await asUser(staff.userId, async (tx) => ({
    stores: await tx`select * from core.stores where brand_id = ${staff.brand.id} order by created_at`,
    hooks: await tx`select topic, status, received_at, error from core.webhook_events where brand_id = ${staff.brand.id} and source = 'shopify' order by received_at desc limit 15`,
    logs: await tx`select * from core.synchronization_logs where brand_id = ${staff.brand.id} and integration = 'shopify' order by started_at desc limit 15`,
    candidates: await tx`select s.id, o.order_number, s.tracking_number from track.shipments s join track.orders o on o.id = s.order_id
                          where s.brand_id = ${staff.brand.id} and s.fulfillment_id is not null and s.tracking_number is not null and s.is_demo = false
                          order by s.created_at desc limit 20`,
  }));
  const credsOk = Boolean(e.SHOPIFY_CLIENT_ID && e.SHOPIFY_CLIENT_SECRET) || stores.some((s) => s.status === 'verified');
  return (
    <>
      <PageHeader title="Shopify connections" description={`Admin GraphQL API ${e.SHOPIFY_API_VERSION}. Stores in the Madvert Labs Shopify organization connect with the client credentials grant; tokens last 24 hours and renew automatically.`} />
      {sp.ok && <Notice tone="ok">{sp.ok}</Notice>}
      {sp.err && <Notice tone="bad">{sp.err}</Notice>}
      {!credsOk && <Notice tone="warn">Shopify is not connected yet. Paste the app’s Client ID and Client secret on the <a className="font-semibold underline" href="/connections">Connections</a> page; it is tested and orders import right away.</Notice>}
      {stores.map((s) => (
        <Card key={s.id} className="mb-4">
          <CardHeader title={s.display_name ?? s.shop_domain} description={`${s.shop_domain} · verified ${fmtDate(s.verified_at, staff.brand.timezone)} · last import ${fmtDate(s.last_order_sync_at, staff.brand.timezone)}`} action={<ConnBadge status={s.status} />} />
          <CardBody className="grid gap-4">
            {s.last_error && <Notice tone="bad">{s.last_error}</Notice>}
            <p className="text-xs text-muted">Granted scopes: {(s.granted_scopes as string[]).join(', ') || 'unknown until first token'}</p>
            <div className="flex flex-wrap gap-3">
              <form action={verifyStoreAction}><input type="hidden" name="id" value={s.id} /><Button size="sm" disabled={!credsOk}>Verify connection</Button></form>
              <form action={startImport} className="flex items-center gap-2"><input type="hidden" name="id" value={s.id} />
                <Select name="days" defaultValue="60" className="h-8 w-40"><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="60">Last 60 days</option><option value="365">Last 365 days (needs read_all_orders)</option></Select>
                <Button size="sm" variant="outline" disabled={s.status !== 'verified'}>Import orders</Button></form>
            </div>
            <div className="rounded-lg border border-line p-3 text-sm">
              <p className="font-semibold">Branded tracking URL write-back {s.writeback_enabled ? <Badge tone="ok">On</Badge> : <Badge>Off</Badge>}</p>
              <p className="mt-1 text-xs text-muted">Replaces the courier URL on Shopify fulfillments with your branded link so Shopify shipping emails point to your site. Needs the write_merchant_managed_fulfillment_orders scope. The courier&apos;s own URL is kept here and still shown on your page. Test on one shipment first.</p>
              <form action={testWriteback} className="mt-2 flex flex-wrap items-center gap-2"><input type="hidden" name="id" value={s.id} />
                <Select name="shipment_id" className="h-8 w-64" required>{candidates.map((c) => <option key={c.id} value={c.id}>{c.order_number} · {c.tracking_number}</option>)}</Select>
                <Button size="sm" variant="outline" disabled={!candidates.length || s.status !== 'verified'}>Test on this shipment</Button></form>
              {s.writeback_tested_at && <form action={setWriteback} className="mt-2"><input type="hidden" name="id" value={s.id} /><input type="hidden" name="on" value={s.writeback_enabled ? '0' : '1'} />
                <Button size="sm" variant={s.writeback_enabled ? 'ghost' : 'default'}>{s.writeback_enabled ? 'Turn write-back off' : 'Turn write-back on'}</Button>
                <span className="ml-2 text-xs text-muted">Tested {fmtDate(s.writeback_tested_at, staff.brand.timezone)}</span></form>}
            </div>
          </CardBody>
        </Card>
      ))}
      <Card className="mb-4">
        <CardHeader title="Connect a store" description="Step 1 of the connection wizard. The store must belong to the same Shopify organization as the app (client credentials grant). External merchants will use the authorization code flow." />
        <CardBody><form action={addStore} className="flex flex-wrap items-end gap-2"><Label>Store domain<Input name="shop_domain" placeholder="r0ep6h-9p.myshopify.com" required className="w-72" /></Label><Button size="sm">Add store</Button></form></CardBody>
      </Card>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Webhooks" description={`Declared in shopify.app.toml and delivered to ${e.MT_APP_URL}/api/webhooks/shopify. Topics: ${TOPICS.join(', ')}.`} />
          <Table><thead><tr><Th>Received</Th><Th>Topic</Th><Th>Status</Th></tr></thead>
            <tbody>{hooks.map((h, i) => <tr key={i}><Td className="text-xs">{fmtDate(h.received_at, staff.brand.timezone)}</Td><Td className="font-mono text-xs">{h.topic}</Td><Td><Badge tone={h.status === 'processed' ? 'ok' : h.status === 'failed' ? 'bad' : 'neutral'}>{h.status}</Badge>{h.error && <span className="block text-xs text-red-600">{h.error}</span>}</Td></tr>)}
              {hooks.length === 0 && <tr><Td colSpan={3} className="text-center text-xs text-muted">No webhooks received yet.</Td></tr>}</tbody></Table>
        </Card>
        <Card>
          <CardHeader title="Synchronization log" />
          <Table><thead><tr><Th>Started</Th><Th>Operation</Th><Th>Result</Th></tr></thead>
            <tbody>{logs.map((l) => <tr key={l.id}><Td className="text-xs">{fmtDate(l.started_at, staff.brand.timezone)}</Td><Td className="text-xs">{l.operation}</Td><Td className="text-xs"><Badge tone={l.status === 'succeeded' ? 'ok' : l.status === 'failed' ? 'bad' : 'warn'}>{l.status}</Badge> {l.items_processed ? `${l.items_processed} items` : ''} {l.message}</Td></tr>)}
              {logs.length === 0 && <tr><Td colSpan={3} className="text-center text-xs text-muted">Nothing yet.</Td></tr>}</tbody></Table>
        </Card>
      </div>
    </>
  );
}

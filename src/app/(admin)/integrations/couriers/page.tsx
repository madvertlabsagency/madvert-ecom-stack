import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { env } from '@/core/env';
import { STATUSES, STATUS_META } from '@/modules/track/status';
import { Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { ConnBadge } from '@/components/admin/status-badge';
import { fmtDate } from '@/lib/utils';
import { addMapping, rotateWebhookSecret, saveConnection, setConnectionEnabled } from '../../ops-actions';
import { SecretForm } from './secret-form';

export const metadata = { title: 'Courier connections' };

export default async function CourierConnections() {
  const staff = await requireBrand();
  const { conns, providers, mappings, unmapped } = await asUser(staff.userId, async (tx) => ({
    conns: await tx`select * from track.courier_connections where brand_id = ${staff.brand.id} order by created_at`,
    providers: await tx`select code, name, integration_status from track.courier_providers order by name`,
    mappings: await tx`select * from track.courier_status_mappings where brand_id = ${staff.brand.id} or brand_id is null order by provider_code, provider_status`,
    unmapped: await tx`select distinct e.provider_status, s.provider_code from track.shipment_exceptions x join track.shipments s on s.id = x.shipment_id
                        join track.shipment_events e on e.shipment_id = s.id and e.canonical_status = 'unknown'
                        where x.brand_id = ${staff.brand.id} and x.kind = 'unmapped_status' and x.status <> 'resolved' and e.provider_status is not null`,
  }));
  const appUrl = env().MT_APP_URL;
  return (
    <>
      <PageHeader title="Courier connections" description="Link each courier you use. Shopify tracking-company names route Shopify fulfillments to the right connection." />
      <Notice tone="warn">Connect Insta World on the <a className="font-semibold underline" href="/connections">Connections</a> page. Leopards, PostEx and Trax are <b>awaiting documentation</b>. Their API adapters will be built from the official documentation you requested. For those couriers, use manual updates, CSV import, Shopify fulfillment events or the generic signed webhook.</Notice>
      <div className="grid gap-4 xl:grid-cols-2">
        {conns.map((c) => (
          <Card key={c.id}>
            <CardHeader title={c.label} description={`${c.provider_code} · last checked ${fmtDate(c.last_checked_at, staff.brand.timezone)}`} action={<ConnBadge status={c.status} />} />
            <CardBody className="grid gap-3">
              {c.last_error && <Notice tone="bad">{c.last_error}</Notice>}
              <form action={saveConnection} className="grid gap-2 md:grid-cols-2">
                <input type="hidden" name="id" value={c.id} /><input type="hidden" name="provider_code" value={c.provider_code} />
                <Label>Label<Input name="label" defaultValue={c.label} /></Label>
                <Label hint="Comma separated, as typed in Shopify fulfillments.">Shopify tracking company names<Input name="shopify_company_names" defaultValue={(c.shopify_company_names as string[]).join(', ')} /></Label>
                <Label>Transit SLA (days)<Input name="transit_sla_days" type="number" defaultValue={c.transit_sla_days} /></Label>
                <Label>COD settlement (days after delivery)<Input name="cod_settlement_days" type="number" defaultValue={c.cod_settlement_days} /></Label>
                <Label>Poll interval (minutes)<Input name="poll_interval_minutes" type="number" defaultValue={c.poll_interval_minutes} /></Label>
                <div className="flex items-end"><Button size="sm" variant="outline">Save</Button></div>
              </form>
              {c.provider_code === 'generic' && (
                <div className="grid gap-2 rounded-lg bg-canvas p-3 text-xs">
                  <p className="font-semibold">Webhook endpoint</p>
                  <p className="break-all font-mono">{`${appUrl}/api/webhooks/courier/generic/${c.id}`}</p>
                  <p>Sign each body with <code>X-Madvert-Signature: sha256=&lt;hex HMAC&gt;</code>. Format: docs/COURIER_INTEGRATION.md. The connection becomes verified after the first valid signed delivery.</p>
                  <SecretForm id={c.id} action={rotateWebhookSecret} />
                </div>
              )}
              <form action={setConnectionEnabled}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="enable" value={c.status === 'disabled' ? '1' : '0'} />
                <Button size="sm" variant="ghost">{c.status === 'disabled' ? 'Enable' : 'Disable'}</Button></form>
            </CardBody>
          </Card>
        ))}
        <Card>
          <CardHeader title="Add a courier connection" />
          <CardBody>
            <form action={saveConnection} className="grid gap-3 md:grid-cols-2">
              <Label>Provider<Select name="provider_code">{providers.map((p) => <option key={p.code} value={p.code}>{p.name} ({String(p.integration_status).replace('_', ' ')})</option>)}</Select></Label>
              <Label>Label<Input name="label" required placeholder="Leopards (Lahore account)" /></Label>
              <Label>Shopify tracking company names<Input name="shopify_company_names" placeholder="Leopards Courier, LCS" /></Label>
              <Label>Transit SLA (days)<Input name="transit_sla_days" type="number" defaultValue={5} /></Label>
              <Label>COD settlement (days)<Input name="cod_settlement_days" type="number" defaultValue={7} /></Label>
              <Label>Poll interval (minutes)<Input name="poll_interval_minutes" type="number" defaultValue={180} /></Label>
              <div className="md:col-span-2"><Button size="sm">Add connection</Button></div>
            </form>
          </CardBody>
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader title="Status mappings" description="How each courier's wording becomes a canonical status. Unknown wording is never guessed: it is flagged below until you map it." />
        <CardBody>
          {unmapped.length > 0 && <Notice tone="warn">Unmapped courier statuses: {unmapped.map((u) => `${u.provider_code}: “${u.provider_status}”`).join(', ')}</Notice>}
          <form action={addMapping} className="mb-4 grid gap-2 md:grid-cols-4">
            <Select name="provider_code">{providers.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</Select>
            <Input name="provider_status" placeholder="Courier wording, e.g. 'Shipment Picked'" required />
            <Select name="canonical_status">{STATUSES.map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}</Select>
            <Button size="sm">Save mapping</Button>
          </form>
        </CardBody>
        <Table>
          <thead><tr><Th>Provider</Th><Th>Courier wording</Th><Th>Canonical status</Th><Th>Scope</Th></tr></thead>
          <tbody>{mappings.map((m) => <tr key={m.id}><Td>{m.provider_code}</Td><Td className="font-mono text-xs">{m.provider_status}</Td><Td>{STATUS_META[m.canonical_status as keyof typeof STATUS_META]?.label}</Td><Td className="text-xs">{m.brand_id ? 'This brand' : 'Platform default'}</Td></tr>)}</tbody>
        </Table>
      </Card>
    </>
  );
}

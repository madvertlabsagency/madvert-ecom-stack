import { notFound } from 'next/navigation';
import { can, requireBrand } from '@/core/auth';
import { asSystem, asUser } from '@/core/db';
import { decrypt } from '@/core/crypto';
import { trackingUrl } from '@/modules/track/tokens';
import { STATUSES, STATUS_META } from '@/modules/track/status';
import { Badge, Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { StatusBadge } from '@/components/admin/status-badge';
import { CopyButton } from '@/components/admin/client';
import { fmtDate, fmtMoney } from '@/lib/utils';
import { addEvent, issueLink, updateShipment } from '../actions';

export default async function ShipmentDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireBrand();
  const tz = staff.brand.timezone;
  const d = await asUser(staff.userId, async (tx) => {
    const [s] = await tx`select s.*, o.order_number, o.customer_first_name, o.ship_city as order_city, o.is_cod, o.total_amount, o.currency,
                                o.financial_status, o.fulfillment_status, o.order_status, o.source as order_source, f.name as fulfillment_name,
                                cc.label as connection_label, b.tracking_page_url
                           from track.shipments s left join track.orders o on o.id = s.order_id
                           left join track.fulfillments f on f.id = s.fulfillment_id
                           left join track.courier_connections cc on cc.id = s.courier_connection_id
                           join core.brands b on b.id = s.brand_id
                          where s.id = ${id} and s.brand_id = ${staff.brand.id}`;
    if (!s) return null;
    return {
      s,
      events: await tx`select * from track.shipment_events where shipment_id = ${id} order by occurred_at desc, recorded_at desc`,
      exceptions: await tx`select * from track.shipment_exceptions where shipment_id = ${id} order by opened_at desc`,
      cod: (await tx`select * from track.cod_settlements where shipment_id = ${id}`)[0] ?? null,
      siblings: s.order_id ? await tx`select id, tracking_number, current_status from track.shipments where order_id = ${s.order_id} and id <> ${id}` : [],
      conns: await tx`select id, label from track.courier_connections where brand_id = ${staff.brand.id} order by label`,
      notes: await tx`select event, channel, status, skip_reason, created_at from track.notification_jobs where shipment_id = ${id} order by created_at desc limit 20`,
    };
  });
  if (!d) notFound();
  const { s } = d;
  // The link is only rebuilt server-side for staff with support access; staff roles cannot read token rows directly.
  const link = can(staff.brand.role, 'support') && s.tracking_page_url
    ? await asSystem(async (tx) => {
        const [t] = await tx`select token_ciphertext from track.tracking_tokens where brand_id = ${staff.brand.id} and revoked_at is null
                              and (expires_at is null or expires_at > now()) and (order_id = ${s.order_id} or (order_id is null and shipment_id = ${id})) limit 1`;
        return t ? trackingUrl(s.tracking_page_url, decrypt(t.token_ciphertext)) : null;
      })
    : null;
  const canOperate = can(staff.brand.role, 'operate');
  const nowLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }).format(new Date()).replace(' ', 'T');

  return (
    <>
      <PageHeader title={`${s.order_number ?? 'Shipment'}${s.tracking_number ? ` · ${s.tracking_number}` : ''}`}
        description={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={s.current_status} /> since {fmtDate(s.current_status_at, tz)}{s.is_demo && <Badge tone="demo">Demo data</Badge>}</span>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <div className="grid gap-4">
          <Card>
            <CardHeader title="Shipment timeline" description="Every event received, newest first. Events marked “history only” arrived late or out of order and did not change the status." />
            <Table>
              <thead><tr><Th>When</Th><Th>Status</Th><Th>Courier status</Th><Th>Details</Th><Th>Source</Th></tr></thead>
              <tbody>
                {d.events.map((e) => (
                  <tr key={e.id}>
                    <Td className="whitespace-nowrap text-xs">{fmtDate(e.occurred_at, tz)}</Td>
                    <Td><StatusBadge status={e.canonical_status} />{!e.applied && <Badge className="ml-1">History only</Badge>}{e.is_correction && <Badge tone="warn" className="ml-1">Correction</Badge>}</Td>
                    <Td className="font-mono text-xs">{e.provider_status ?? '—'}</Td>
                    <Td className="text-xs">{e.description}{e.location && <span className="block text-muted">{e.location}</span>}{e.correction_reason && <span className="block text-amber-700">Reason: {e.correction_reason}</span>}</Td>
                    <Td className="text-xs">{e.source}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
          {canOperate && (
            <Card>
              <CardHeader title="Record a tracking event" description="For couriers without an API, phone confirmations, or a verified correction. Late events never roll the status back unless marked as a correction." />
              <CardBody>
                <form action={addEvent} className="grid gap-3 md:grid-cols-2">
                  <input type="hidden" name="shipment_id" value={id} />
                  <Label>Status<Select name="status" defaultValue={s.current_status}>{STATUSES.filter((x) => x !== 'unknown').map((x) => <option key={x} value={x}>{STATUS_META[x].label}</option>)}</Select></Label>
                  <Label>Happened at ({tz})<Input type="datetime-local" name="occurred_at" defaultValue={nowLocal} required /></Label>
                  <Label>Description (shown to the customer)<Input name="description" maxLength={500} /></Label>
                  <Label>Location<Input name="location" maxLength={160} /></Label>
                  <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" name="correction" /> This corrects a wrong status (audited)</label>
                  <Label>Correction reason<Input name="reason" maxLength={300} /></Label>
                  <div className="md:col-span-2"><Button type="submit">Save event</Button></div>
                </form>
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="Exceptions and tasks" />
            <Table>
              <thead><tr><Th>Opened</Th><Th>Type</Th><Th>Message</Th><Th>Status</Th></tr></thead>
              <tbody>
                {d.exceptions.map((e) => <tr key={e.id}><Td className="text-xs">{fmtDate(e.opened_at, tz)}</Td><Td>{e.kind}</Td><Td className="text-xs">{e.message}</Td><Td><Badge tone={e.status === 'resolved' ? 'ok' : 'warn'}>{e.status}</Badge></Td></tr>)}
                {d.exceptions.length === 0 && <tr><Td colSpan={4} className="text-center text-xs text-muted">No exceptions.</Td></tr>}
              </tbody>
            </Table>
          </Card>
        </div>
        <div className="grid content-start gap-4">
          <Card>
            <CardHeader title="Customer tracking link" description="Opaque, random token. Shows status and timeline only: no address, phone or email." />
            <CardBody className="grid gap-3 text-sm">
              {!s.tracking_page_url && <Notice tone="warn">Set the tracking page URL in Brand management first.</Notice>}
              {link ? <><p className="break-all rounded-lg bg-canvas p-2 font-mono text-[11px]">{link}</p><div className="flex gap-2"><CopyButton value={link} label="Copy link" /><a className="text-xs underline" href={link} target="_blank" rel="noreferrer noopener">Open</a></div></> : <p className="text-xs text-muted">No link issued yet. Links are created automatically at dispatch.</p>}
              {can(staff.brand.role, 'support') && s.tracking_page_url && (
                <form action={issueLink} className="flex gap-2">
                  <input type="hidden" name="shipment_id" value={id} />
                  {link ? <><input type="hidden" name="rotate" value="1" /><Button size="sm" variant="outline">Replace link (old one stops working)</Button></> : <Button size="sm">Create link</Button>}
                </form>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Details" />
            <CardBody className="grid gap-1.5 text-sm">
              <p><span className="text-muted">Order:</span> {s.order_number ?? '—'} {s.order_source && <Badge>{s.order_source}</Badge>}</p>
              <p><span className="text-muted">Customer:</span> {s.customer_first_name ?? '—'}</p>
              <p><span className="text-muted">City:</span> {s.ship_city ?? s.order_city ?? '—'}</p>
              <p><span className="text-muted">Order status:</span> {s.order_status ?? '—'} · <span className="text-muted">Payment:</span> {s.financial_status ?? '—'}</p>
              <p><span className="text-muted">Fulfillment:</span> {s.fulfillment_name ?? '—'}</p>
              <p><span className="text-muted">Courier:</span> {s.connection_label ?? s.courier_name ?? s.provider_code}</p>
              <p><span className="text-muted">Courier status:</span> {s.provider_status ?? '—'}</p>
              <p><span className="text-muted">Dispatched:</span> {fmtDate(s.dispatched_at, tz)} · <span className="text-muted">Delivered:</span> {fmtDate(s.delivered_at, tz)}</p>
              <p><span className="text-muted">Estimated delivery:</span> {s.estimated_delivery_at ? `${fmtDate(s.estimated_delivery_at, tz, false)} (${s.estimated_delivery_source})` : 'Awaiting courier confirmation'}</p>
              <p><span className="text-muted">Last courier update:</span> {fmtDate(s.last_courier_update_at, tz)}</p>
              {s.courier_tracking_url && <p><a className="text-electric underline" href={s.courier_tracking_url} target="_blank" rel="noreferrer noopener">Courier tracking page</a></p>}
              {d.siblings.length > 0 && <p><span className="text-muted">Other parcels:</span> {d.siblings.map((x) => <a key={x.id} className="mr-2 underline" href={`/shipments/${x.id}`}>{x.tracking_number ?? 'pending'}</a>)}</p>}
            </CardBody>
          </Card>
          {canOperate && (
            <Card>
              <CardHeader title="Courier assignment" />
              <CardBody>
                <form action={updateShipment} className="grid gap-3">
                  <input type="hidden" name="shipment_id" value={id} />
                  <Label>Tracking number<Input name="tracking_number" defaultValue={s.tracking_number ?? ''} /></Label>
                  <Label>Courier display name<Input name="courier_name" defaultValue={s.courier_name ?? ''} /></Label>
                  <Label>Courier connection<Select name="courier_connection_id" defaultValue={s.courier_connection_id ?? ''}><option value="">None</option>{d.conns.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select></Label>
                  <Button size="sm" variant="outline">Save</Button>
                </form>
              </CardBody>
            </Card>
          )}
          <Card>
            <CardHeader title="COD" />
            <CardBody className="text-sm">
              {d.cod ? (
                <div className="grid gap-1">
                  <p>Expected {fmtMoney(d.cod.expected_amount, staff.brand.currency)} · Settled {fmtMoney(d.cod.settled_amount, staff.brand.currency)}</p>
                  <p>Outstanding {fmtMoney(d.cod.outstanding_amount, staff.brand.currency)} · <Badge tone={d.cod.status === 'settled' ? 'ok' : d.cod.status === 'overdue' || d.cod.status === 'discrepancy' ? 'bad' : 'warn'}>{d.cod.status}</Badge></p>
                  <p className="text-xs text-muted">Reference {d.cod.settlement_reference ?? '—'} · expected by {d.cod.expected_settlement_date ? String(d.cod.expected_settlement_date).slice(0, 10) : '—'}</p>
                </div>
              ) : <p className="text-xs text-muted">Not a COD shipment.</p>}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Notifications" />
            <CardBody className="grid gap-1 text-xs">
              {d.notes.map((n, i) => <p key={i}>{n.event} · {n.channel} · <Badge>{n.status}</Badge> {n.skip_reason && <span className="text-muted">{n.skip_reason}</span>}</p>)}
              {d.notes.length === 0 && <p className="text-muted">None for this shipment.</p>}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

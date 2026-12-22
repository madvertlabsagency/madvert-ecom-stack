import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { PO_FLOW } from '@/modules/supply/procurement';
import { Button, Input, Label, LinkButton, PageHeader, Table, Td, Th, Notice } from '@/components/ui';
import { Flash, Money, Qty, Section, StatusBadge, label } from '@/components/supply/ui';
import { poStepAction, dispatchAction } from '../../actions';
import { ReceiveForm } from '../../shipments/receive-form';

export default async function PO({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const d = await asUser(staff.userId, async (tx) => {
    const [po] = await tx`select p.*, p.order_date::text as od, p.expected_dispatch::text as ed, p.expected_delivery::text as eta, s.name as supplier, w.code as wh, w.name as whname
      from supply.purchase_orders p join supply.suppliers s on s.id = p.supplier_id join supply.warehouses w on w.id = p.destination_warehouse_id where p.id = ${id} and p.brand_id = ${staff.brand.id}`;
    if (!po) return null;
    const lines = await tx`select l.*, l.qty_ordered::text qo, l.qty_cancelled::text qc, l.qty_dispatched::text qd, l.qty_received::text qr, l.qty_accepted::text qa, l.qty_rejected::text qx, l.unit_price_minor::text up, i.sku, i.name, i.base_unit
      from supply.purchase_order_lines l join supply.items i on i.id = l.item_id where l.purchase_order_id = ${id} order by line_no`;
    const ships = await tx`select sh.*, sh.dispatched_on::text dd, sh.expected_arrival::text ea, sh.arrived_on::text ad from supply.shipments sh where sh.purchase_order_id = ${id} order by sh.created_at`;
    const sl = await tx`select sl.*, sl.qty_dispatched::text qd, sl.qty_received::text qr, sl.qty_damaged::text qdm, sl.qty_missing::text qm, i.sku, i.base_unit, i.track_expiry from supply.shipment_lines sl join supply.items i on i.id = sl.item_id join supply.shipments s on s.id = sl.shipment_id where s.purchase_order_id = ${id}`;
    const fin = await tx`select kind, status, amount_minor, created_at from supply.finance_requests where source_id = ${id} or source_id in (select id from supply.grns where purchase_order_id = ${id}) order by created_at`;
    return { po, lines, ships, sl, fin };
  });
  if (!d) notFound();
  const { po, lines, ships, sl, fin } = d;
  const next = (PO_FLOW[po.status] ?? []).filter((s) => !['approved', 'approval_required', 'cancelled', 'draft'].includes(s));
  const canDispatch = ['approved', 'sent', 'confirmed', 'in_production', 'ready', 'partially_dispatched', 'partially_received'].includes(po.status);
  const Step = ({ step, children, variant }: { step: string; children: React.ReactNode; variant?: 'outline' | 'danger' | 'accent' }) => (
    <form action={poStepAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="step" value={step} /><Button size="sm" variant={variant}>{children}</Button></form>);
  return (
    <>
      <PageHeader title={`${po.number} · ${po.supplier}`} description={<>Deliver to {po.wh} ({po.whname}) · ordered {po.od} · expected dispatch {po.ed ?? '—'} · delivery {po.eta ?? '—'} · <StatusBadge s={po.status} /></>}
        actions={<LinkButton size="sm" variant="outline" href={`/supply/purchase-orders/${id}/pdf`}>Download PDF</LinkButton>} />
      <Flash sp={sp} />
      <div className="mb-6 flex flex-wrap gap-2">
        {po.status === 'draft' && <Step step="submit">Submit for approval</Step>}
        {['draft', 'approval_required'].includes(po.status) && staff.caps.approve && <Step step="approve" variant="accent">Approve</Step>}
        {next.map((s) => <Step key={s} step={s} variant="outline">Mark {label(s).toLowerCase()}</Step>)}
        {!['received', 'closed', 'cancelled'].includes(po.status) && <Step step="cancelled" variant="outline">Cancel undispatched quantity</Step>}
        {['partially_received', 'received', 'dispatched'].includes(po.status) && <Step step="close" variant="outline">Close order</Step>}
      </div>
      <Section title="Lines" description="Each quantity is in exactly one state: not yet dispatched, in transit, received (awaiting inspection, accepted or rejected).">
        <Table><thead><tr><Th>Item</Th><Th className="text-right">Ordered</Th><Th className="text-right">Not dispatched</Th><Th className="text-right">In transit</Th><Th className="text-right">Received</Th><Th className="text-right">Accepted</Th><Th className="text-right">Rejected</Th><Th className="text-right">Line total</Th></tr></thead>
          <tbody>{lines.map((l) => { const transit = sl.filter((x) => x.po_line_id === l.id).reduce((s, x) => s + Number(x.qd) - Number(x.qr) - Number(x.qdm) - Number(x.qm), 0); const notD = Math.max(0, Number(l.qo) - Number(l.qc) - Number(l.qd)); return (
            <tr key={l.id}><Td>{l.sku}<div className="text-[11px] text-muted">{l.name} · {Number(l.order_unit_qty)} {l.order_unit}</div></Td><Td className="text-right"><Qty v={l.qo} unit={l.base_unit} /></Td><Td className="text-right"><Qty v={notD} unit={l.base_unit} /></Td>
              <Td className="text-right"><Qty v={transit} unit={l.base_unit} /></Td><Td className="text-right"><Qty v={l.qr} unit={l.base_unit} /></Td><Td className="text-right"><Qty v={l.qa} unit={l.base_unit} /></Td><Td className="text-right"><Qty v={l.qx} unit={l.base_unit} /></Td>
              <Td className="text-right"><Money v={Number(l.line_total_minor)} cur={cur} /></Td></tr>); })}</tbody></Table>
        <div className="grid gap-1 border-t border-line p-5 text-right text-sm">
          <p>Subtotal <Money v={Number(po.subtotal_minor)} cur={cur} /></p>{Number(po.discount_minor) > 0 && <p>Discount −<Money v={Number(po.discount_minor)} cur={cur} /></p>}{Number(po.tax_minor) > 0 && <p>Tax <Money v={Number(po.tax_minor)} cur={cur} /></p>}
          {Number(po.transport_minor) > 0 && <p>Transport <Money v={Number(po.transport_minor)} cur={cur} /></p>}<p className="font-bold">Total <Money v={Number(po.total_minor)} cur={cur} /></p>
          {Number(po.advance_minor) > 0 && <p className="text-xs text-muted">Advance requested <Money v={Number(po.advance_minor)} cur={cur} />: record the payment in Madvert Profit.</p>}
        </div>
      </Section>
      {canDispatch && <Section title="Record supplier dispatch" description="When the supplier sends goods. Stock on hand does not change until you receive them.">
        <form action={dispatchAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="key" value={crypto.randomUUID()} />
          {lines.map((l, i) => { const notD = Math.max(0, Number(l.qo) - Number(l.qc) - Number(l.qd)); return notD > 0 && (
            <Label key={l.id} hint={`${notD.toLocaleString('en-PK')} ${l.base_unit} outstanding`}>{l.sku} ({l.order_unit})<input type="hidden" name={`line[${i}].poLineId`} value={l.id} /><Input name={`line[${i}].qty`} inputMode="decimal" placeholder={`in ${l.order_unit}`} /></Label>); })}
          <Label>Dispatched on<Input type="date" name="date" defaultValue={staff.today} /></Label>
          <Label>Expected arrival<Input type="date" name="expectedArrival" defaultValue={po.eta ?? ''} /></Label>
          <Label>From<Input name="origin" placeholder="e.g. Chitral" /></Label>
          <Label>Carrier<Input name="carrier" /></Label>
          <Label>Tracking number<Input name="tracking" /></Label>
          <Label hint="Added to landed cost">Transport cost (PKR)<Input name="transport" inputMode="decimal" /></Label>
          <Button className="self-end" disabled={!staff.caps.operate}>Record dispatch</Button>
        </form>
      </Section>}
      {ships.map((s) => (
        <Section key={s.id} title={`Shipment ${s.number}`} description={`Dispatched ${s.dd}${s.origin ? ` from ${s.origin}` : ''} · expected ${s.ea ?? '—'}${s.ad ? ` · arrived ${s.ad}` : ''}${s.carrier ? ` · ${s.carrier}` : ''}${s.tracking_number ? ` ${s.tracking_number}` : ''}`} action={<StatusBadge s={s.status} />}>
          {['in_transit', 'partially_received'].includes(s.status) ? <ReceiveForm shipmentId={s.id} back={`/supply/purchase-orders/${id}`} today={staff.today} lines={sl.filter((x) => x.shipment_id === s.id).map((x) => ({ id: x.id, sku: x.sku, unit: x.base_unit, open: Number(x.qd) - Number(x.qr) - Number(x.qdm) - Number(x.qm), trackExpiry: x.track_expiry }))} disabled={!staff.caps.operate} />
            : <Table><tbody>{sl.filter((x) => x.shipment_id === s.id).map((x) => <tr key={x.id}><Td>{x.sku}</Td><Td>dispatched <Qty v={x.qd} unit={x.base_unit} /></Td><Td>received <Qty v={x.qr} unit={x.base_unit} /></Td><Td>damaged <Qty v={x.qdm} unit={x.base_unit} /></Td><Td>missing <Qty v={x.qm} unit={x.base_unit} /></Td></tr>)}</tbody></Table>}
        </Section>))}
      <Section title="Madvert Profit">
        {fin.length === 0 ? <p className="p-5 text-sm text-muted">Nothing sent to finance yet. Approval creates a commitment; accepted goods create a bill request.</p> :
          <Table><tbody>{fin.map((f, i) => <tr key={i}><Td>{label(f.kind)}</Td><Td><StatusBadge s={f.status} /></Td><Td className="text-right"><Money v={Number(f.amount_minor)} cur={cur} /></Td></tr>)}</tbody></Table>}
        <Notice tone="info">Never paid automatically. Pay the supplier in Madvert Profit; Supply only shows what was ordered and received.</Notice>
      </Section>
    </>
  );
}

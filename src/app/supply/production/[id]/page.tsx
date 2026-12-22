import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { capacityAt, productionMetrics } from '@/modules/supply/production';
import { q, s } from '@/modules/supply/qty';
import { Button, Input, Label, PageHeader, Table, Td, Th, Notice } from '@/components/ui';
import { Flash, Money, Qty, Section, StatusBadge } from '@/components/supply/ui';
import { productionStepAction } from '../../actions';

export default async function Order({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const d = await asUser(staff.userId, async (tx) => {
    const [o] = await tx`select o.*, o.planned_qty::text pq, o.actual_output_qty::text aq, o.rejected_qty::text rq, i.sku, i.name, i.track_expiry, w.code wh, l.code as lot, l.unit_cost_minor::text as unit_cost
      from supply.production_orders o join supply.items i on i.id = o.item_id join supply.warehouses w on w.id = o.warehouse_id left join supply.lots l on l.id = o.output_lot_id where o.id = ${id} and o.brand_id = ${staff.brand.id}`;
    if (!o) return null;
    const cap = await capacityAt(tx, staff.brand.id, o.warehouse_id, o.bom_id, q(o.pq));
    const mats = await tx`select pm.*, pm.qty_reserved::text r, pm.qty_issued::text iss, pm.qty_consumed::text c, pm.qty_returned::text ret, i.sku, i.base_unit, i.id as item_id, l.code as lot from supply.production_materials pm join supply.items i on i.id = pm.item_id join supply.lots l on l.id = pm.lot_id where pm.production_order_id = ${id} order by i.sku`;
    return { o, cap, mats };
  });
  if (!d) notFound();
  const { o, cap, mats } = d;
  const Step = ({ step, children }: { step: string; children: React.ReactNode }) => <form action={productionStepAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="step" value={step} /><Button size="sm">{children}</Button></form>;
  const m = o.aq ? productionMetrics({ planned_qty: o.pq, actual_output_qty: o.aq, rejected_qty: o.rq }) : null;
  const itemsUsed = [...new Map(mats.map((x) => [x.item_id, x])).values()];
  return (
    <>
      <PageHeader title={`${o.number} · ${o.sku}`} description={<>{o.name} · {o.wh} · planned {Number(o.pq).toLocaleString('en-PK')} units · <StatusBadge s={o.status} /></>} />
      <Flash sp={sp} />
      <div className="mb-6 flex flex-wrap gap-2">
        {o.status === 'draft' && staff.caps.approve && <Step step="approve">Approve</Step>}
        {o.status === 'approved' && <Step step="reserve">Reserve materials</Step>}
        {o.status === 'materials_reserved' && <Step step="start">Issue materials and start</Step>}
        {['draft', 'approved', 'materials_reserved'].includes(o.status) && <Step step="cancel">Cancel</Step>}
      </div>
      {['draft', 'approved'].includes(o.status) && <Section title={`Material check: you can make ${s(cap.maxUnits)} of ${Number(o.pq)}`} description={`Limited by ${cap.limiting.join(', ')}.`}>
        <Table><thead><tr><Th>Component</Th><Th className="text-right">Needed</Th><Th className="text-right">Available</Th><Th className="text-right">Shortage</Th></tr></thead>
          <tbody>{cap.rows.map((r) => <tr key={r.itemId}><Td>{r.sku}</Td><Td className="text-right"><Qty v={s(r.required!)} unit={r.baseUnit} /></Td><Td className="text-right"><Qty v={s(r.available)} unit={r.baseUnit} /></Td><Td className={`text-right ${r.shortage! > 0n ? 'font-bold text-bad' : ''}`}><Qty v={s(r.shortage!)} unit={r.baseUnit} /></Td></tr>)}</tbody></Table>
      </Section>}
      {mats.length > 0 && <Section title="Materials (by lot, first-expiry first)">
        <Table><thead><tr><Th>Item</Th><Th>Lot</Th><Th className="text-right">Reserved</Th><Th className="text-right">Issued</Th><Th className="text-right">Consumed</Th><Th className="text-right">Returned</Th></tr></thead>
          <tbody>{mats.map((x) => <tr key={x.id}><Td>{x.sku}</Td><Td className="text-xs">{x.lot}</Td><Td className="text-right"><Qty v={x.r} unit={x.base_unit} /></Td><Td className="text-right"><Qty v={x.iss} unit={x.base_unit} /></Td><Td className="text-right"><Qty v={x.c} unit={x.base_unit} /></Td><Td className="text-right"><Qty v={x.ret} unit={x.base_unit} /></Td></tr>)}</tbody></Table>
      </Section>}
      {o.status === 'in_progress' && <Section title="Complete the batch" description="Enter actual output and actual consumption. Unused issued material goes back to available stock. The batch goes to quality hold.">
        <form action={productionStepAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="step" value="complete" />
          <Label>Good units<Input name="good" inputMode="numeric" required defaultValue={Number(o.pq)} /></Label>
          <Label>Rejected units<Input name="rejected" inputMode="numeric" defaultValue="0" /></Label>
          <Label>Batch number<Input name="lotCode" placeholder="automatic if blank" /></Label>
          <Label>Expiry{o.track_expiry && ' (required)'}<Input type="date" name="expiryDate" /></Label>
          <Label>Labour (PKR)<Input name="labor" inputMode="decimal" /></Label>
          <Label>Processing (PKR)<Input name="processing" inputMode="decimal" /></Label>
          <Label>Overhead (PKR)<Input name="overhead" inputMode="decimal" /></Label>
          <div className="md:col-span-4"><p className="mb-2 text-xs font-semibold text-muted">Actual consumption (blank = everything issued was used)</p>
            <div className="grid gap-2 md:grid-cols-4">{itemsUsed.map((x) => <Label key={x.item_id}>{x.sku} ({x.base_unit})<Input name={`consumed.${x.item_id}`} inputMode="decimal" placeholder={String(mats.filter((y) => y.item_id === x.item_id).reduce((a, y) => a + Number(y.iss), 0))} /></Label>)}</div></div>
          <Button className="w-fit">Complete batch</Button>
        </form>
      </Section>}
      {o.lot && <Section title={`Output batch ${o.lot}`}>
        <div className="grid gap-2 p-5 text-sm sm:grid-cols-3">
          <p>Good output: <b>{Number(o.aq).toLocaleString('en-PK')}</b> · rejected {Number(o.rq ?? 0).toLocaleString('en-PK')}</p>
          <p>Yield vs plan: <b>{m?.yieldPct ?? '—'}%</b> · waste {m?.wastePct ?? '—'}%</p>
          <p>Cost per unit: <b>{o.unit_cost ? <Money v={Number(o.unit_cost)} cur={cur} /> : 'unknown'}</b> (materials <Money v={o.material_cost_minor} cur={cur} /> + labour/processing/overhead <Money v={Number(o.labor_minor) + Number(o.processing_minor) + Number(o.overhead_minor)} cur={cur} />)</p>
        </div>
        {o.status === 'quality_control' && <Notice tone="warn">Waiting for a quality controller in <a className="font-semibold underline" href="/supply/quality">Quality control</a>. It is not available to sell until approved.</Notice>}
      </Section>}
    </>
  );
}

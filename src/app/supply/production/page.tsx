import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { capacityAt } from '@/modules/supply/production';
import { warehousesList } from '@/modules/supply/lookups';
import { q, s } from '@/modules/supply/qty';
import { Badge, Button, Input, Label, PageHeader, Select, Table, Td, Th, Notice } from '@/components/ui';
import { Flash, Qty, Section, StatusBadge, label } from '@/components/supply/ui';
import { createProductionAction } from '../actions';

export const metadata = { title: 'Production' };
export default async function Production({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const d = await asUser(staff.userId, async (tx) => {
    const whs = (await warehousesList(tx, staff.brand.id)).filter((w) => w.status === 'active');
    const wh = sp.w ?? whs[0]?.id;
    const boms = await tx`select b.id, b.item_id, b.version, b.kind, b.spec_status, b.notes, i.sku, i.name from supply.boms b join supply.items i on i.id = b.item_id where b.brand_id = ${staff.brand.id} and b.status = 'active' order by b.kind, i.sku`;
    const target = sp.target && /^\d+$/.test(sp.target) ? q(sp.target) : undefined;
    const caps = wh ? await Promise.all(boms.filter((b) => b.kind === 'manufacture').map(async (b) => ({ b, c: await capacityAt(tx, staff.brand.id, wh, b.id, target) }))) : [];
    const orders = await tx`select o.id, o.number, o.status, o.mode, o.planned_qty::text pq, o.actual_output_qty::text aq, o.planned_start::text ps, o.planned_end::text pe, i.sku, w.code as wh
      from supply.production_orders o join supply.items i on i.id = o.item_id join supply.warehouses w on w.id = o.warehouse_id where o.brand_id = ${staff.brand.id} order by o.created_at desc limit 50`;
    return { whs, wh, boms, caps, orders, target };
  });
  return (
    <>
      <PageHeader title="Production & bills of materials" description="How many finished units you can make from what is in stock, which component limits you, and production orders from draft to release." />
      <Flash sp={sp} />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <Label>Warehouse<Select name="w" defaultValue={d.wh}>{d.whs.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</Select></Label>
        <Label>Target quantity<Input name="target" defaultValue={sp.target ?? ''} placeholder="e.g. 400" inputMode="numeric" /></Label>
        <Button size="sm" variant="outline">Calculate</Button>
      </form>
      {d.caps.map(({ b, c }) => (
        <Section key={b.id} title={`${b.sku} · can make ${s(c.maxUnits)} now`} description={<>Limited by <b>{c.limiting.join(', ')}</b>. BOM v{b.version} · spec <Badge tone={b.spec_status === 'validated' ? 'ok' : 'warn'}>{label(b.spec_status)}</Badge>{b.notes ? ` · ${b.notes}` : ''}</>}>
          <Table><thead><tr><Th>Component</Th><Th className="text-right">Per unit (incl. yield)</Th><Th className="text-right">Available</Th><Th className="text-right">Enough for</Th>{d.target !== undefined && <><Th className="text-right">Needed for {s(d.target)}</Th><Th className="text-right">Shortage</Th></>}</tr></thead>
            <tbody>{c.rows.map((r) => <tr key={r.itemId} className={c.limiting.includes(r.sku) ? 'bg-amber-50 dark:bg-amber-950/30' : ''}><Td>{r.sku}<div className="text-[11px] text-muted">{r.name}{Number(r.yieldPct) < 100 ? ` · ${Number(r.yieldPct)}% yield` : ''}</div></Td>
              <Td className="text-right"><Qty v={s(r.perUnit)} unit={r.baseUnit} /></Td><Td className="text-right"><Qty v={s(r.available)} unit={r.baseUnit} /></Td><Td className="text-right">{s(r.canMake)} units</Td>
              {d.target !== undefined && <><Td className="text-right"><Qty v={s(r.required!)} unit={r.baseUnit} /></Td><Td className={`text-right ${r.shortage! > 0n ? 'font-bold text-bad' : ''}`}><Qty v={s(r.shortage!)} unit={r.baseUnit} /></Td></>}</tr>)}</tbody></Table>
        </Section>))}
      {d.boms.some((b) => b.spec_status !== 'validated') && <Notice tone="warn">BOMs marked sample or unverified are illustrative. Processing methods, yields and formulations must be confirmed by qualified staff before real production; only validated BOMs can be approved outside the demo workspace.</Notice>}
      <Section title="Production orders">
        <Table><thead><tr><Th>Order</Th><Th>Product</Th><Th>Where</Th><Th className="text-right">Planned</Th><Th className="text-right">Good output</Th><Th>Dates</Th><Th>Status</Th></tr></thead>
          <tbody>{d.orders.map((o) => <tr key={o.id}><Td><a className="font-semibold text-electric" href={`/supply/production/${o.id}`}>{o.number}</a></Td><Td>{o.sku}<div className="text-[11px] text-muted">{label(o.mode)}</div></Td><Td>{o.wh}</Td>
            <Td className="text-right">{Number(o.pq).toLocaleString('en-PK')}</Td><Td className="text-right">{o.aq ? Number(o.aq).toLocaleString('en-PK') : '—'}</Td><Td className="text-xs">{o.ps ?? '—'} → {o.pe ?? '—'}</Td><Td><StatusBadge s={o.status} /></Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Start production" id="new">
        <form action={createProductionAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label>Product<Select name="itemId">{d.boms.filter((b) => b.kind === 'manufacture').map((b) => <option key={b.item_id} value={b.item_id}>{b.sku} · {b.name}</option>)}</Select></Label>
          <Label>Warehouse<Select name="warehouseId">{d.whs.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</Select></Label>
          <Label>Quantity (units)<Input name="qty" inputMode="numeric" required /></Label>
          <Label>Type<Select name="mode"><option value="in_house">In-house manufacturing</option><option value="packaging_only">Packaging only</option><option value="repackaging">Repackaging</option><option value="assembly">Assembly</option><option value="outsourced">Outsourced</option></Select></Label>
          <Label>Planned start<Input type="date" name="plannedStart" /></Label>
          <Label>Planned completion<Input type="date" name="plannedEnd" /></Label>
          <Label className="md:col-span-1">Notes<Input name="notes" /></Label>
          <Button className="self-end" disabled={!staff.caps.produce}>Create draft</Button>
        </form>
      </Section>
    </>
  );
}

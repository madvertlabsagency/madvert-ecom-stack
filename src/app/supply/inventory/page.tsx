import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { pipeline } from '@/modules/supply/insight';
import { itemsList, warehousesList } from '@/modules/supply/lookups';
import { REASON_CODES } from '@/modules/supply/stock';
import { UNITS } from '@/modules/supply/units';
import { Button, Input, Label, LinkButton, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Help, KIND_LABEL, Money, Qty, Section } from '@/components/supply/ui';
import { addStockAction, createItemAction } from '../actions';

export const metadata = { title: 'Inventory' };
const KINDS = Object.entries(KIND_LABEL);

export default async function Inventory({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const { rows, items, whs } = await asUser(staff.userId, async (tx) => ({ rows: await pipeline(tx, staff.brand.id, sp.w || null), items: await itemsList(tx, staff.brand.id), whs: await warehousesList(tx, staff.brand.id) }));
  const kinds = sp.kind === 'packaging' ? ['packaging', 'consumable'] : sp.kind === 'raw_material' ? ['raw_material', 'ingredient'] : sp.kind ? [sp.kind] : null;
  const term = (sp.q ?? '').toLowerCase();
  const list = rows.filter((r) => (!kinds || kinds.includes(r.kind)) && (!term || r.sku.toLowerCase().includes(term) || r.name.toLowerCase().includes(term)));
  return (
    <>
      <PageHeader title={sp.kind ? `Inventory · ${KIND_LABEL[sp.kind] ?? sp.kind}` : 'All inventory'} description="Live balances from the stock ledger. Every change is a movement with a reason; nothing is overwritten."
        actions={<><LinkButton href="#add" size="sm">Add stock</LinkButton><LinkButton href="/supply/reports" size="sm" variant="outline">Export</LinkButton></>} />
      <Flash sp={sp} />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <Label>Type<Select name="kind" defaultValue={sp.kind ?? ''}><option value="">All</option>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>
        <Label>Warehouse<Select name="w" defaultValue={sp.w ?? ''}><option value="">All warehouses</option>{whs.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select></Label>
        <Label>Search<Input name="q" defaultValue={sp.q ?? ''} placeholder="SKU or name" /></Label>
        <Button variant="outline" size="sm">Show</Button>
      </form>
      <Help>
        <p>On hand = available + reserved + quality hold + damaged. Work in progress and goods in transit are shown separately, so nothing is counted twice.</p>
        <p>Supplier in transit and on order are not yet yours to use. Grams are shown as kg above 1,000 g. Value is at landed lot cost and excludes damaged stock.</p>
      </Help>
      <Section title={`${list.length} items`}>
        <Table><thead><tr><Th>Item</Th><Th className="text-right">Available</Th><Th className="text-right">Reserved</Th><Th className="text-right">Quality hold</Th><Th className="text-right">Damaged</Th><Th className="text-right">In production</Th><Th className="text-right">In transit</Th><Th className="text-right">On order</Th><Th className="text-right">Value</Th></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.id}><Td><a className="font-semibold text-electric" href={`/supply/inventory/${r.id}`}>{r.sku}</a><div className="text-[11px] text-muted">{r.name} · {KIND_LABEL[r.kind]}</div></Td>
              <Td className="text-right font-bold"><Qty v={r.available} unit={r.base_unit} /></Td><Td className="text-right"><Qty v={r.reserved} unit={r.base_unit} /></Td><Td className="text-right"><Qty v={r.quality_hold} unit={r.base_unit} /></Td>
              <Td className="text-right"><Qty v={r.damaged} unit={r.base_unit} /></Td><Td className="text-right"><Qty v={r.wip + r.in_production} unit={r.base_unit} /></Td>
              <Td className="text-right"><Qty v={r.own_in_transit + r.supplier_in_transit} unit={r.base_unit} /></Td><Td className="text-right"><Qty v={r.on_order} unit={r.base_unit} /></Td>
              <Td className="text-right">{r.value_known ? <Money v={r.value_minor} cur={cur} /> : <span title="Some lots have no cost">≥ <Money v={r.value_minor} cur={cur} /></span>}</Td></tr>
          ))}</tbody></Table>
      </Section>
      <Section title="Add stock" id="add" description="Opening balances, found stock or supplier bonus goods. Purchases should go through a purchase order and Receive Shipment instead, so suppliers and costs stay linked.">
        <form action={addStockAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="key" value={crypto.randomUUID()} />
          <Label>Item<Select name="itemId" required>{items.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name} ({i.base_unit})</option>)}</Select></Label>
          <Label>Warehouse<Select name="warehouseId" required>{whs.filter((w) => w.status === 'active').map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</Select></Label>
          <Label>Quantity<Input name="qty" inputMode="decimal" required placeholder="e.g. 12.5" /></Label>
          <Label>Unit<Select name="unit">{Object.keys(UNITS).map((u) => <option key={u} value={u}>{u}</option>)}</Select></Label>
          <Label>Reason<Select name="reason">{Object.entries(REASON_CODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>
          <Label hint="Per the unit above, in PKR. Blank = standard cost.">Unit cost<Input name="unitCost" inputMode="decimal" /></Label>
          <Label>Supplier lot / batch<Input name="supplierLot" /></Label>
          <Label>Expiry date<Input name="expiryDate" type="date" /></Label>
          <Label className="md:col-span-3">Note<Input name="note" /></Label>
          <Button className="self-end" disabled={!staff.caps.operate}>Add stock</Button>
        </form>
      </Section>
      <Section title="New item" description="Raw material, packaging, finished product or bundle. Quantities are stored in the base unit (grams, millilitres or pieces) and can be entered in any compatible unit.">
        <form action={createItemAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label>SKU<Input name="sku" required placeholder="RM-SHI-001" /></Label>
          <Label>Name<Input name="name" required /></Label>
          <Label>Type<Select name="kind">{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Label>
          <Label>Base unit<Select name="baseUnit"><option value="pc">Pieces</option><option value="g">Grams (mass)</option><option value="ml">Millilitres (volume)</option></Select></Label>
          <Label hint="PKR per unit below">Standard cost<Input name="standardCost" inputMode="decimal" /></Label>
          <Label>Cost unit<Select name="standardCostUnit">{Object.keys(UNITS).map((u) => <option key={u} value={u}>{u}</option>)}</Select></Label>
          <label className="flex items-center gap-2 self-end text-xs"><input type="checkbox" name="requiresQc" /> Inspect on receipt</label>
          <label className="flex items-center gap-2 self-end text-xs"><input type="checkbox" name="trackExpiry" /> Track expiry</label>
          <Button className="w-fit" disabled={!staff.caps.configure}>Add item</Button>
        </form>
      </Section>
    </>
  );
}

import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { itemsList, warehousesList } from '@/modules/supply/lookups';
import { UNITS } from '@/modules/supply/units';
import { costOf, q } from '@/modules/supply/qty';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Qty, Section, StatusBadge, label } from '@/components/supply/ui';
import { reportDamageAction, decideDamageAction } from '../actions';

export const metadata = { title: 'Damage & wastage' };
const REASONS = ['broken', 'printing_defect', 'transport_damage', 'expired', 'manufacturing_waste', 'lost', 'contaminated', 'other'];
export default async function Damage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const d = await asUser(staff.userId, async (tx) => ({
    rows: await tx`select d.id, d.number, d.status, d.reason, d.quantity::text qty, d.unit_cost_minor::text cost, d.recovery_minor, d.description, d.disposition, d.created_at, i.sku, i.base_unit, w.code wh, l.code lot
      from supply.damage_records d join supply.items i on i.id = d.item_id join supply.warehouses w on w.id = d.warehouse_id join supply.lots l on l.id = d.lot_id where d.brand_id = ${staff.brand.id} order by d.status <> 'reported', d.created_at desc limit 200`,
    trend: await tx`select reason, count(*)::int n, sum(quantity * coalesce(unit_cost_minor, 0))::float8 as loss from supply.damage_records where brand_id = ${staff.brand.id} and status <> 'rejected' group by reason order by loss desc`,
    items: await itemsList(tx, staff.brand.id), whs: await warehousesList(tx, staff.brand.id),
  }));
  return (
    <>
      <PageHeader title="Damage & wastage" description="Damaged stock is moved out of available immediately. A manager then approves the write-off (sent to Madvert Profit) or returns it to stock. Nothing is written off automatically." />
      <Flash sp={sp} />
      <Section title="Records">
        <Table><thead><tr><Th>Record</Th><Th>Item</Th><Th>Reason</Th><Th className="text-right">Quantity</Th><Th className="text-right">Loss at cost</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>{d.rows.map((r) => <tr key={r.id}><Td>{r.number}<div className="text-[11px] text-muted">{r.wh} · lot {r.lot}</div></Td><Td>{r.sku}</Td><Td>{label(r.reason)}{r.description && <div className="text-[11px] text-muted">{r.description}</div>}</Td>
            <Td className="text-right"><Qty v={r.qty} unit={r.base_unit} /></Td><Td className="text-right">{r.cost ? <Money v={costOf(q(r.qty), r.cost)} cur={cur} /> : 'cost unknown'}</Td><Td><StatusBadge s={r.status} />{r.disposition && <div className="text-[11px] text-muted">{label(r.disposition)}</div>}</Td>
            <Td>{r.status === 'reported' && staff.caps.approve && <div className="flex gap-1">
              <form action={decideDamageAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="decision" value="approve" /><Select name="disposition" className="h-8 w-36 text-xs"><option value="write_off">Write off</option><option value="return_to_supplier">Return to supplier</option><option value="dispose">Dispose</option></Select><Button size="sm" className="mt-1">Approve</Button></form>
              <form action={decideDamageAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="decision" value="reject" /><Button size="sm" variant="outline">Not damaged</Button></form></div>}</Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Wastage by reason" description="Approved and pending records, at lot cost.">
        <Table><tbody>{d.trend.map((t) => <tr key={t.reason}><Td>{label(t.reason)}</Td><Td className="text-right">{t.n} records</Td><Td className="text-right"><Money v={Math.round(t.loss)} cur={cur} /></Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Record damage" id="new">
        <form action={reportDamageAction} className="grid gap-3 p-5 md:grid-cols-4">
          <input type="hidden" name="key" value={crypto.randomUUID()} />
          <Label>Item<Select name="itemId">{d.items.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}</Select></Label>
          <Label>Warehouse<Select name="warehouseId">{d.whs.filter((w) => w.status === 'active').map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</Select></Label>
          <Label>Quantity<Input name="qty" inputMode="decimal" required /></Label>
          <Label>Unit<Select name="unit">{Object.keys(UNITS).map((u) => <option key={u}>{u}</option>)}</Select></Label>
          <Label>Reason<Select name="reason">{REASONS.map((r) => <option key={r} value={r}>{label(r)}</option>)}</Select></Label>
          <Label>Department<Input name="department" placeholder="Warehouse, transport, production…" /></Label>
          <Label>Recovery value (PKR)<Input name="recovery" inputMode="decimal" /></Label>
          <Label>What happened<Input name="description" /></Label>
          <Button className="w-fit" disabled={!staff.caps.operate}>Record damage</Button>
        </form>
      </Section>
    </>
  );
}

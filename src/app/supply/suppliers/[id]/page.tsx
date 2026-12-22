import { notFound } from 'next/navigation';
import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { itemsList } from '@/modules/supply/lookups';
import { UNITS } from '@/modules/supply/units';
import { Badge, Button, Input, Label, LinkButton, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Money, Qty, Section, StatusBadge } from '@/components/supply/ui';
import { supplierItemAction, linkVendorAction } from '../../actions';

export default async function Supplier({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const d = await asUser(staff.userId, async (tx) => {
    const [s] = await tx`select * from supply.suppliers where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!s) return null;
    const mats = await tx`select i.id, i.sku, i.name, i.base_unit, si.unit_price_minor::text as price, si.moq::text as moq, si.production_lead_days, si.transport_lead_days, si.is_preferred from supply.supplier_items si join supply.items i on i.id = si.item_id where si.supplier_id = ${id} order by i.sku`;
    const pos = await tx`select id, number, status, order_date::text as d, expected_delivery::text as eta, total_minor from supply.purchase_orders where supplier_id = ${id} order by order_date desc, number desc`;
    // Delivery performance: shipments received vs expected, and quality acceptance.
    const [perf] = await tx`select count(*) filter (where sh.status = 'received')::int as delivered, count(*) filter (where sh.status = 'received' and sh.arrived_on <= coalesce(sh.expected_arrival, sh.arrived_on))::int as on_time,
        avg(sh.arrived_on - p.order_date) filter (where sh.arrived_on is not null)::float8 as lead
      from supply.shipments sh join supply.purchase_orders p on p.id = sh.purchase_order_id where p.supplier_id = ${id}`;
    const [qa] = await tx`select coalesce(sum(qty_accepted), 0)::float8 a, coalesce(sum(qty_rejected), 0)::float8 r from supply.purchase_order_lines pl join supply.purchase_orders p on p.id = pl.purchase_order_id where p.supplier_id = ${id}`;
    const prices = await tx`select i.sku, i.base_unit, sp.unit_price_minor::text as price, sp.effective_date::text as d, sp.source from supply.supplier_prices sp join supply.items i on i.id = sp.item_id where sp.supplier_id = ${id} order by sp.effective_date desc limit 20`;
    const party = s.profit_party_id ? (await tx`select name from profit.parties where id = ${s.profit_party_id}`)[0] : null;
    return { s, mats, pos, perf, qa, prices, party, items: await itemsList(tx, staff.brand.id) };
  });
  if (!d) notFound();
  const { s, mats, pos, perf, qa, prices, party, items } = d;
  const per = (u: string) => (u === 'g' ? 'kg' : u === 'ml' ? 'l' : 'pc');
  const scale = (u: string) => (u === 'pc' ? 1 : 1000);
  const acceptance = qa!.a + qa!.r > 0 ? Math.round((qa!.a / (qa!.a + qa!.r)) * 1000) / 10 : null;
  return (
    <>
      <PageHeader title={s.name} description={<>{[s.contact_name, s.phone, s.whatsapp && `WhatsApp ${s.whatsapp}`, s.email, s.city].filter(Boolean).join(' · ') || 'No contact details yet'}{s.is_sample_profile && <Badge tone="demo" className="ml-2">Sample details: replace</Badge>}</>}
        actions={<LinkButton size="sm" href={`/supply/purchase-orders?supplier=${id}#new`}>New purchase order</LinkButton>} />
      <Flash sp={sp} />
      {s.notes && <p className="mb-4 text-sm text-muted">{s.notes}</p>}
      <div className="mb-6 grid gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-line bg-surface p-3 text-sm"><p className="text-[11px] text-muted">Payment terms</p><p className="font-bold">{s.payment_terms_days ?? '—'} days{s.advance_pct ? ` · ${Number(s.advance_pct)}% advance` : ''}</p></div>
        <div className="rounded-lg border border-line bg-surface p-3 text-sm"><p className="text-[11px] text-muted">On-time deliveries</p><p className="font-bold">{perf!.delivered ? `${perf!.on_time} of ${perf!.delivered}` : 'No deliveries yet'}</p></div>
        <div className="rounded-lg border border-line bg-surface p-3 text-sm"><p className="text-[11px] text-muted">Average actual lead time</p><p className="font-bold">{perf!.lead ? `${Math.round(perf!.lead)} days` : 'Not enough data'}</p></div>
        <div className="rounded-lg border border-line bg-surface p-3 text-sm"><p className="text-[11px] text-muted">Quality acceptance</p><p className="font-bold">{acceptance === null ? 'Not enough data' : `${acceptance}%`}</p></div>
      </div>
      <Section title="Madvert Profit" description="Bills, payments and the balance owed are kept only in Madvert Profit, so there is one supplier ledger.">
        <div className="flex flex-wrap items-center gap-3 p-5 text-sm">{party ? <>Linked to Profit vendor <b>{party.name}</b>. <a className="text-electric" href={`/profit/vendors/${s.profit_party_id}`}>Open statement in Profit</a></> : <>
          Not linked yet. <form action={linkVendorAction}><input type="hidden" name="supplierId" value={id} /><Button size="sm" variant="outline" disabled={!staff.caps.finance}>Link or create the Profit vendor</Button></form></>}</div>
      </Section>
      <Section title="Materials supplied">
        <Table><thead><tr><Th>Item</Th><Th className="text-right">Price</Th><Th className="text-right">MOQ</Th><Th>Lead time</Th></tr></thead>
          <tbody>{mats.map((m) => <tr key={m.id}><Td><a className="text-electric" href={`/supply/inventory/${m.id}`}>{m.sku}</a> {m.name}{m.is_preferred && <Badge tone="info" className="ml-1">Preferred</Badge>}</Td>
            <Td className="text-right">{m.price ? <><Money v={Number(m.price) * scale(m.base_unit)} cur={cur} />/{per(m.base_unit)}</> : '—'}</Td><Td className="text-right"><Qty v={m.moq} unit={m.base_unit} /></Td><Td>{m.production_lead_days ?? 0} days production + {m.transport_lead_days ?? 0} transport</Td></tr>)}</tbody></Table>
        <form action={supplierItemAction} className="grid gap-3 border-t border-line p-5 md:grid-cols-6">
          <input type="hidden" name="supplierId" value={id} />
          <Label className="md:col-span-2">Item<Select name="itemId">{items.map((i) => <option key={i.id} value={i.id}>{i.sku} · {i.name}</option>)}</Select></Label>
          <Label hint="PKR">Price<Input name="price" inputMode="decimal" /></Label>
          <Label>Per<Select name="priceUnit">{Object.keys(UNITS).map((u) => <option key={u}>{u}</option>)}</Select></Label>
          <Label>MOQ<Input name="moq" inputMode="decimal" /></Label>
          <Label>MOQ unit<Select name="moqUnit">{Object.keys(UNITS).map((u) => <option key={u}>{u}</option>)}</Select></Label>
          <Label>Production days<Input name="productionLeadDays" inputMode="numeric" /></Label>
          <Label>Transport days<Input name="transportLeadDays" inputMode="numeric" /></Label>
          <label className="flex items-center gap-2 self-end text-xs"><input type="checkbox" name="isPreferred" /> Preferred</label>
          <Button className="self-end" disabled={!staff.caps.procure}>Save material</Button>
        </form>
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Purchase orders"><Table><tbody>{pos.map((p) => <tr key={p.id}><Td><a className="text-electric" href={`/supply/purchase-orders/${p.id}`}>{p.number}</a></Td><Td>{p.d}</Td><Td><StatusBadge s={p.status} /></Td><Td className="text-right"><Money v={Number(p.total_minor)} cur={cur} /></Td></tr>)}</tbody></Table></Section>
        <Section title="Price history"><Table><tbody>{prices.map((p, i) => <tr key={i}><Td>{p.d}</Td><Td>{p.sku}</Td><Td className="text-right"><Money v={Number(p.price) * scale(p.base_unit)} cur={cur} />/{per(p.base_unit)}</Td><Td className="text-xs text-muted">{p.source}</Td></tr>)}</tbody></Table></Section>
      </div>
    </>
  );
}

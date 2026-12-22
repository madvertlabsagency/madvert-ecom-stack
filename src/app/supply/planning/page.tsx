import { asUser } from '@/core/db';
import { requireSupply } from '@/modules/supply/context';
import { replenishmentPlan, type PlanRow } from '@/modules/supply/insight';
import { costOf, q } from '@/modules/supply/qty';
import { Button, Input, Label, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Help, Money, Qty, Section, StatusBadge } from '@/components/supply/ui';

export const metadata = { title: 'Replenishment planner' };
const num = (v: string | undefined, d: number, min: number, max: number) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v !== undefined ? Math.min(max, Math.max(min, n)) : d; };

export default async function Planning({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireSupply();
  const cur = staff.settings.currency;
  const sim = Boolean(sp.sim);
  const scenario = { demandFactor: num(sp.demand, 1, 0, 10), supplierDelayDays: num(sp.delay, 0, 0, 120), yieldFactor: num(sp.yield, 1, 0.1, 1.5) };
  const { base, alt } = await asUser(staff.userId, async (tx) => ({ base: await replenishmentPlan(tx, staff.brand.id, staff.today), alt: sim ? await replenishmentPlan(tx, staff.brand.id, staff.today, scenario) : null }));
  const spend = (rows: PlanRow[]) => rows.reduce((s, r) => s + (r.recommendQty > 0 && r.supplier?.price ? costOf(q(String(r.recommendQty)), r.supplier.price) ?? 0 : 0), 0);
  const order = ['stockout', 'critical', 'reorder', 'watch', 'excess', 'ok', 'no_data'];
  const rows = [...base].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return (
    <>
      <PageHeader title={sim ? 'What-if simulator' : 'Replenishment planner'} description="Calculated by ordinary software from your stock, open orders, shipments, production and sales history. Recommendations are suggestions: nothing is ordered automatically." />
      <Help>
        <p><b>Daily need</b>: weighted moving average of the last 7/28/90 days of sales, ignoring days the product was out of stock. Raw materials and packaging get their need from finished-product demand through the BOM (including yield).</p>
        <p><b>Reorder point</b> = daily need × lead time + safety stock. <b>Inventory position</b> = available + everything confirmed and coming (quality hold, in transit, on order, production). Reserved stock is not available, so customer orders are not counted twice.</p>
        <p><b>Recommended order</b>: when the position is at or below the reorder point, enough to cover the lead time plus the target cover days, rounded up to the supplier's MOQ. <b>Runs out</b>: the first day the day-by-day projection cannot meet demand.</p>
      </Help>
      <form className="mb-6 flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface p-4">
        <input type="hidden" name="sim" value="1" />
        <Label hint="2 = sales double">Demand multiplier<Input name="demand" defaultValue={sp.demand ?? '1'} inputMode="decimal" className="w-28" /></Label>
        <Label hint="Every open order and shipment arrives later">Supplier delay (days)<Input name="delay" defaultValue={sp.delay ?? '0'} inputMode="numeric" className="w-28" /></Label>
        <Label hint="0.9 = 10% lower manufacturing yield">Yield factor<Input name="yield" defaultValue={sp.yield ?? '1'} inputMode="decimal" className="w-28" /></Label>
        <Button size="sm">Run scenario</Button>{sim && <a href="/supply/planning" className="text-xs text-electric">Back to plan</a>}
      </form>
      {alt && <Section title="Scenario vs current plan" description={`Demand × ${scenario.demandFactor}, suppliers +${scenario.supplierDelayDays} days, yield × ${scenario.yieldFactor}. Simulations never create purchase orders.`}>
        <Table><thead><tr><Th>Item</Th><Th>Now: status</Th><Th>Now: runs out</Th><Th>Scenario: status</Th><Th>Scenario: runs out</Th><Th className="text-right">Scenario: order</Th></tr></thead>
          <tbody>{alt.filter((a) => a.daily > 0).map((a) => { const b = base.find((x) => x.item.id === a.item.id)!; return (
            <tr key={a.item.id}><Td>{a.item.sku}</Td><Td><StatusBadge s={b.status} /></Td><Td>{b.stockoutDate ?? '—'}</Td><Td><StatusBadge s={a.status} /></Td><Td className={a.stockoutDate && a.stockoutDate !== b.stockoutDate ? 'font-bold text-bad' : ''}>{a.stockoutDate ?? '—'}</Td><Td className="text-right"><Qty v={a.recommendQty} unit={a.item.base_unit} /></Td></tr>); })}</tbody></Table>
        <p className="px-5 py-3 text-sm">Purchase budget needed: now <Money v={spend(base)} cur={cur} /> · scenario <b><Money v={spend(alt)} cur={cur} /></b> (at preferred supplier prices, before transport).</p>
      </Section>}
      {rows.some((r) => r.sufficiency === 'low' || r.sufficiency === 'none') && <Notice tone="warn">Some items have little or no sales history, so their forecasts are rough or zero. Add a manual forecast if you expect sales.</Notice>}
      <Section title="Plan" description={`Today ${staff.today}. Right: spending if every recommendation is ordered.`} action={<span className="text-sm font-bold"><Money v={spend(base)} cur={cur} /></span>}>
        <Table><thead><tr><Th>Item</Th><Th>Status</Th><Th className="text-right">Available</Th><Th className="text-right">Daily need</Th><Th className="text-right">Cover</Th><Th className="text-right">Reorder point</Th><Th className="text-right">Position</Th><Th>Runs out</Th><Th>Next arrival</Th><Th>Recommend</Th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.item.id}><Td><a className="font-semibold text-electric" href={`/supply/inventory/${r.item.id}`}>{r.item.sku}</a><div className="text-[11px] text-muted">{r.demandSource === 'dependent' ? 'Need from BOM' : r.sufficiency === 'none' ? 'No sales history' : `Forecast: ${r.sufficiency}${r.trendPct !== null ? `, trend ${r.trendPct > 0 ? '+' : ''}${r.trendPct}%` : ''}`}</div></Td>
            <Td><StatusBadge s={r.status} /></Td><Td className="text-right"><Qty v={r.item.available} unit={r.item.base_unit} /></Td><Td className="text-right"><Qty v={Math.round(r.daily * 100) / 100} unit={r.item.base_unit} /><div className="text-[10px] text-muted">{r.conservative.toFixed(1)}–{r.optimistic.toFixed(1)}</div></Td>
            <Td className="text-right">{r.coverDays === null ? '—' : `${Math.floor(r.coverDays)} d`}</Td><Td className="text-right"><Qty v={Math.round(r.reorderPoint)} unit={r.item.base_unit} /></Td><Td className="text-right"><Qty v={Math.round(r.position)} unit={r.item.base_unit} /></Td>
            <Td className={r.stockoutBeforeNextArrival ? 'font-bold text-bad' : ''}>{r.stockoutDate ?? '—'}</Td><Td className="text-xs">{r.nextArrival ? `${r.nextArrival.date} · ${r.nextArrival.label}` : '—'}</Td>
            <Td>{r.recommendQty > 0 ? <><b><Qty v={r.recommendQty} unit={r.item.base_unit} /></b><div className="text-[11px] text-muted">{r.supplier ? `${r.supplier.name}, order by ${r.orderByDate}` : `make by ${r.orderByDate}`}</div>
              {r.supplier && <a className="text-[11px] text-electric" href={`/supply/purchase-orders?supplier=${r.supplier.id}#new`}>Draft PO</a>}</> : '—'}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

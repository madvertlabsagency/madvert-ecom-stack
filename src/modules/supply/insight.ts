/** Read models: stock pipeline per item, valuation, replenishment plan, dashboard figures. Read-only (works under RLS). */
import type { Tx } from '@/core/db';
import { q, toNumber } from './qty';
import { perUnit } from './bom';
import { loadBom } from './production';
import { forecast, inventoryPosition, policy, project, recommendQty, orderBy, addDays, type Arrival, type DemandDay } from './planning';

const OPEN_PO = ['approved', 'sent', 'confirmed', 'in_production', 'ready', 'partially_dispatched', 'dispatched', 'partially_received'];

export interface ItemPipeline {
  id: string; sku: string; name: string; kind: string; base_unit: 'g' | 'ml' | 'pc'; requires_qc: boolean;
  available: number; reserved: number; quality_hold: number; damaged: number; wip: number; own_in_transit: number;
  on_hand: number; supplier_in_transit: number; on_order: number; awaiting_po_approval: number; in_production: number;
  value_minor: number; value_known: boolean;
}

/**
 * Every quantity state of every item, mutually exclusive:
 *  on_hand = available + reserved + quality_hold + damaged (physically in a warehouse, not in production)
 *  wip = issued to production; own_in_transit = our stock moving between warehouses
 *  supplier_in_transit = dispatched by a supplier, not yet received; on_order = approved PO quantity not yet dispatched.
 */
export async function pipeline(tx: Tx, brandId: string, warehouseId?: string | null): Promise<ItemPipeline[]> {
  const wh = warehouseId ?? null;
  const rows = await tx`
    with bal as (
      select b.item_id, b.bucket, sum(b.quantity) as qty,
             sum(b.quantity * coalesce(l.unit_cost_minor, i.standard_cost_minor)) as value, bool_and(coalesce(l.unit_cost_minor, i.standard_cost_minor) is not null or b.quantity = 0) as known
        from supply.balances b join supply.lots l on l.id = b.lot_id join supply.items i on i.id = b.item_id
       where b.brand_id = ${brandId} and (${wh}::uuid is null or b.warehouse_id = ${wh}::uuid) group by 1, 2),
    sup as (
      select sl.item_id, sum(sl.qty_dispatched - sl.qty_received - sl.qty_damaged - sl.qty_missing) as qty
        from supply.shipment_lines sl join supply.shipments s on s.id = sl.shipment_id
       where s.brand_id = ${brandId} and s.status in ('in_transit', 'partially_received') and (${wh}::uuid is null or s.destination_warehouse_id = ${wh}::uuid) group by 1),
    ord as (
      select pl.item_id,
             sum(case when p.status in ${tx(OPEN_PO)} then greatest(pl.qty_ordered - pl.qty_cancelled - pl.qty_dispatched, 0) else 0 end) as on_order,
             sum(case when p.status in ('draft', 'approval_required') then pl.qty_ordered else 0 end) as pending
        from supply.purchase_order_lines pl join supply.purchase_orders p on p.id = pl.purchase_order_id
       where p.brand_id = ${brandId} and (${wh}::uuid is null or p.destination_warehouse_id = ${wh}::uuid) group by 1),
    prod as (
      select item_id, sum(planned_qty) as qty from supply.production_orders
       where brand_id = ${brandId} and status in ('approved', 'materials_reserved', 'in_progress') and (${wh}::uuid is null or warehouse_id = ${wh}::uuid) group by 1)
    select i.id, i.sku, i.name, i.kind, i.base_unit, i.requires_qc,
      coalesce((select qty from bal where item_id = i.id and bucket = 'available'), 0)::text as available,
      coalesce((select qty from bal where item_id = i.id and bucket = 'reserved'), 0)::text as reserved,
      coalesce((select qty from bal where item_id = i.id and bucket = 'quality_hold'), 0)::text as quality_hold,
      coalesce((select qty from bal where item_id = i.id and bucket = 'damaged'), 0)::text as damaged,
      coalesce((select qty from bal where item_id = i.id and bucket = 'wip'), 0)::text as wip,
      coalesce((select qty from bal where item_id = i.id and bucket = 'in_transit'), 0)::text as own_in_transit,
      coalesce((select qty from sup where item_id = i.id), 0)::text as supplier_in_transit,
      coalesce((select on_order from ord where item_id = i.id), 0)::text as on_order,
      coalesce((select pending from ord where item_id = i.id), 0)::text as awaiting_po_approval,
      coalesce((select qty from prod where item_id = i.id), 0)::text as in_production,
      coalesce((select round(sum(value) / 1000000 * 1000000) from bal where item_id = i.id and bucket <> 'damaged'), 0)::text as value,
      coalesce((select bool_and(known) from bal where item_id = i.id), true) as known
    from supply.items i where i.brand_id = ${brandId} and i.is_active order by i.kind, i.sku`;
  return rows.map((r) => {
    const n = (k: string) => toNumber(q(r[k]));
    const available = n('available'), reserved = n('reserved'), qh = n('quality_hold'), dmg = n('damaged');
    return { id: r.id, sku: r.sku, name: r.name, kind: r.kind, base_unit: r.base_unit, requires_qc: r.requires_qc,
      available, reserved, quality_hold: qh, damaged: dmg, wip: n('wip'), own_in_transit: n('own_in_transit'), on_hand: available + reserved + qh + dmg,
      supplier_in_transit: n('supplier_in_transit'), on_order: n('on_order'), awaiting_po_approval: n('awaiting_po_approval'), in_production: n('in_production'),
      value_minor: Math.round(Number(r.value)), value_known: r.known };
  });
}

/** Stock by warehouse and item (for warehouse pages and the inventory list). */
export async function stockByWarehouse(tx: Tx, brandId: string) {
  return tx`select w.id as warehouse_id, w.code, w.name as warehouse, w.status, w.country, i.id as item_id, i.sku, i.name, i.kind, i.base_unit,
      sum(case when b.bucket = 'available' then b.quantity else 0 end)::text as available,
      sum(case when b.bucket = 'reserved' then b.quantity else 0 end)::text as reserved,
      sum(case when b.bucket = 'quality_hold' then b.quantity else 0 end)::text as quality_hold,
      sum(case when b.bucket = 'damaged' then b.quantity else 0 end)::text as damaged,
      sum(case when b.bucket = 'wip' then b.quantity else 0 end)::text as wip,
      sum(case when b.bucket = 'in_transit' then b.quantity else 0 end)::text as in_transit,
      round(sum(case when b.bucket <> 'damaged' then b.quantity * coalesce(l.unit_cost_minor, i.standard_cost_minor, 0) else 0 end))::text as value
    from supply.balances b join supply.items i on i.id = b.item_id join supply.warehouses w on w.id = b.warehouse_id join supply.lots l on l.id = b.lot_id
   where b.brand_id = ${brandId} and b.quantity <> 0 group by w.id, w.code, w.name, w.status, w.country, i.id, i.sku, i.name, i.kind, i.base_unit order by w.code, i.kind, i.sku`;
}

export async function demandHistory(tx: Tx, brandId: string, today: string) {
  const rows = await tx`select item_id, day::text, sum(quantity)::float8 as qty, bool_or(stockout) as stockout from supply.demand_daily
    where brand_id = ${brandId} and day >= ${addDays(today, -120)} and day < ${today} group by item_id, day`;
  const m = new Map<string, DemandDay[]>();
  for (const r of rows) { const l = m.get(r.item_id) ?? []; l.push({ day: r.day, qty: r.qty, stockout: r.stockout }); m.set(r.item_id, l); }
  return m;
}

export interface PlanRow {
  item: ItemPipeline; daily: number; conservative: number; optimistic: number; sufficiency: string; forecastNote: string; demandSource: 'sales' | 'dependent' | 'mixed' | 'none';
  leadDays: number; safetyStock: number; reorderPoint: number; position: number; coverDays: number | null; stockoutDate: string | null; nextArrival: (Arrival & { usable?: string }) | null;
  stockoutBeforeNextArrival: boolean; recommendQty: number; orderByDate: string | null; supplier: { id: string; name: string; moq: number | null; price: string | null } | null;
  status: 'stockout' | 'critical' | 'reorder' | 'watch' | 'ok' | 'excess' | 'no_data'; arrivals: Arrival[]; series: { day: string; stock: number; arriving: number }[]; trendPct: number | null;
}

/**
 * Replenishment plan for every active item. Sellable items use their own sales forecast (bundles exploded into their
 * products); components get dependent demand through active BOMs (finished demand × raw quantity per unit).
 */
export async function replenishmentPlan(tx: Tx, brandId: string, today: string, scenario: { demandFactor?: number; supplierDelayDays?: number; yieldFactor?: number } = {}): Promise<PlanRow[]> {
  const items = await pipeline(tx, brandId);
  const hist = await demandHistory(tx, brandId, today);
  const [st] = await tx`select default_safety_days, default_target_cover_days from supply.settings where brand_id = ${brandId}`;
  const pol = new Map((await tx`select item_id, safety_days, target_cover_days, min_qty::float8, max_qty::float8, reorder_point_override::float8, service_level::float8, lead_days_override from supply.policies where brand_id = ${brandId} and warehouse_id is null`).map((p) => [p.item_id as string, p]));
  const overrides = new Map((await tx`select distinct on (item_id) item_id, daily_qty::float8, reason from supply.forecast_overrides where brand_id = ${brandId} and valid_from <= ${today} and (valid_to is null or valid_to >= ${today}) order by item_id, created_at desc`).map((o) => [o.item_id as string, { daily: o.daily_qty as number, reason: o.reason as string }]));
  const sups = await tx`select distinct on (si.item_id) si.item_id, s.id, s.name, si.moq::float8, si.pack_size::float8, si.unit_price_minor::text as price, coalesce(si.production_lead_days, 0) + coalesce(si.transport_lead_days, 0) as lead
    from supply.supplier_items si join supply.suppliers s on s.id = si.supplier_id where si.brand_id = ${brandId} and s.status = 'active' order by si.item_id, si.is_preferred desc, si.unit_price_minor nulls last`;
  const supBy = new Map(sups.map((x) => [x.item_id as string, x]));
  const boms = await tx`select id, item_id, kind from supply.boms where brand_id = ${brandId} and status = 'active'`;
  const loaded = await Promise.all(boms.map((b) => loadBom(tx, b.id)));
  const factor = scenario.demandFactor ?? 1, yieldF = scenario.yieldFactor ?? 1;

  // 1. Independent demand.
  const fc = new Map<string, ReturnType<typeof forecast>>();
  for (const it of items) fc.set(it.id, forecast(hist.get(it.id) ?? [], today, overrides.get(it.id) ?? null));
  const rate = new Map<string, number>(items.map((it) => [it.id, (fc.get(it.id)!.daily) * factor]));
  const source = new Map<string, PlanRow['demandSource']>(items.map((it) => [it.id, fc.get(it.id)!.daily > 0 ? 'sales' : 'none']));
  const bump = (id: string, v: number) => { rate.set(id, (rate.get(id) ?? 0) + v); source.set(id, source.get(id) === 'sales' ? 'mixed' : 'dependent'); };
  // 2. Bundles explode into products.
  for (const b of loaded.filter((x) => x.kind === 'kit')) { const r = rate.get(b.itemId) ?? 0; if (r > 0) for (const c of b.components) bump(c.itemId, r * toNumber(perUnit(b, c))); }
  // 3. Manufactured products' net requirement drives components (only demand not covered by finished stock in the horizon is irrelevant here: the rate is what consumes components over time).
  for (const b of loaded.filter((x) => x.kind === 'manufacture')) { const r = rate.get(b.itemId) ?? 0; if (r > 0) for (const c of b.components) bump(c.itemId, (r * toNumber(perUnit(b, c))) / yieldF); }

  // Arrivals by item.
  const arr = new Map<string, Arrival[]>();
  const push = (id: string, a: Arrival) => { const l = arr.get(id) ?? []; l.push(a); arr.set(id, l); };
  for (const r of await tx`select sl.item_id, coalesce(s.expected_arrival, s.dispatched_on + 7)::text as d, (sl.qty_dispatched - sl.qty_received - sl.qty_damaged - sl.qty_missing)::float8 as qty, s.number
      from supply.shipment_lines sl join supply.shipments s on s.id = sl.shipment_id where s.brand_id = ${brandId} and s.status in ('in_transit', 'partially_received')`)
    if (r.qty > 0) push(r.item_id, { date: addDays(r.d, scenario.supplierDelayDays ?? 0), qty: r.qty, label: `Shipment ${r.number}` });
  for (const r of await tx`select pl.item_id, coalesce(p.expected_delivery, p.order_date + 30)::text as d, greatest(pl.qty_ordered - pl.qty_cancelled - pl.qty_dispatched, 0)::float8 as qty, p.number
      from supply.purchase_order_lines pl join supply.purchase_orders p on p.id = pl.purchase_order_id where p.brand_id = ${brandId} and p.status in ${tx(OPEN_PO)}`)
    if (r.qty > 0) push(r.item_id, { date: addDays(r.d, scenario.supplierDelayDays ?? 0), qty: r.qty, label: `Order ${r.number}` });
  for (const r of await tx`select tl.item_id, coalesce(t.expected_arrival, t.dispatched_on + 3, ${today}::date)::text as d, (tl.qty_dispatched - tl.qty_received - tl.qty_damaged - tl.qty_missing)::float8 as qty, t.number
      from supply.transfer_lines tl join supply.transfers t on t.id = tl.transfer_id where t.brand_id = ${brandId} and t.status in ('dispatched', 'partially_received')`)
    if (r.qty > 0) push(r.item_id, { date: r.d, qty: r.qty, label: `Transfer ${r.number}` });
  for (const r of await tx`select item_id, coalesce(planned_end, ${addDays(today, 7)}::date)::text as d, planned_qty::float8 as qty, number from supply.production_orders where brand_id = ${brandId} and status in ('approved', 'materials_reserved', 'in_progress')`)
    push(r.item_id, { date: r.d, qty: r.qty * yieldF, label: `Production ${r.number}` });

  return items.filter((it) => it.kind !== 'bundle').map((it) => {
    const f = fc.get(it.id)!; const p = pol.get(it.id); const sup = supBy.get(it.id);
    const daily = rate.get(it.id) ?? 0;
    const leadDays = p?.lead_days_override ?? (sup ? Number(sup.lead) : it.kind === 'finished_good' ? 14 : 21);
    const pl = policy({ daily, sd: f.sd * factor, leadDays, safetyDays: p?.safety_days ?? st?.default_safety_days ?? 14, targetCoverDays: p?.target_cover_days ?? st?.default_target_cover_days ?? 45,
      serviceLevel: p?.service_level, historyDays: f.historyDays, reorderPointOverride: p?.reorder_point_override });
    const arrivals = (arr.get(it.id) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    // Stock in quality hold becomes usable after inspection (assume 2 days).
    if (it.quality_hold > 0) arrivals.unshift({ date: addDays(today, 2), qty: it.quality_hold, label: 'Quality hold release (if accepted)' });
    const position = inventoryPosition({ available: it.available, qualityHold: 0, ownInTransit: 0, supplierInTransit: 0, onOrder: 0, inProduction: 0, backorders: 0 }) + arrivals.reduce((s, a) => s + a.qty, 0);
    const proj = project({ today, available: it.available, daily, arrivals });
    const rec = recommendQty({ position, reorderPoint: pl.reorderPoint, targetStock: pl.targetStock, moq: sup?.moq ?? p?.min_qty ?? null, pack: sup?.pack_size ?? null, maxQty: p?.max_qty ?? null });
    const status: PlanRow['status'] = daily === 0 ? (it.available > 0 ? 'no_data' : 'no_data')
      : it.available <= 0 ? 'stockout' : proj.stockoutBeforeNextArrival || (proj.stockoutDate && proj.stockoutDate <= addDays(today, leadDays)) ? 'critical'
      : position <= pl.reorderPoint ? 'reorder' : proj.coverDays !== null && proj.coverDays < pl.safetyStock / Math.max(daily, 1e-9) + 7 ? 'watch'
      : position > pl.targetStock * 2 ? 'excess' : 'ok';
    return { item: it, daily, conservative: f.conservative * factor, optimistic: f.optimistic * factor, sufficiency: source.get(it.id) === 'dependent' ? 'derived' : f.sufficiency, forecastNote: f.note,
      demandSource: source.get(it.id)!, leadDays, safetyStock: pl.safetyStock, reorderPoint: pl.reorderPoint, position, coverDays: proj.coverDays, stockoutDate: proj.stockoutDate,
      nextArrival: proj.nextArrival, stockoutBeforeNextArrival: proj.stockoutBeforeNextArrival, recommendQty: rec, orderByDate: rec > 0 ? (orderBy(proj.stockoutDate, leadDays, today) ?? today) : null,
      supplier: sup ? { id: sup.id, name: sup.name, moq: sup.moq, price: sup.price } : null, status, arrivals, series: proj.series, trendPct: f.trendPct };
  });
}

export async function dashboard(tx: Tx, brandId: string, today: string) {
  const items = await pipeline(tx, brandId);
  const byKind = (k: string[]) => items.filter((i) => k.includes(i.kind));
  const value = (l: ItemPipeline[]) => l.reduce((s, i) => s + i.value_minor, 0);
  const [po] = await tx`select count(*) filter (where status in ${tx(OPEN_PO)})::int as open, coalesce(sum(total_minor) filter (where status in ${tx(OPEN_PO)}), 0)::bigint as committed,
      count(*) filter (where status = 'approval_required')::int as awaiting_approval,
      count(*) filter (where status in ('approved', 'sent') and expected_dispatch < ${today})::int as overdue_dispatch from supply.purchase_orders where brand_id = ${brandId}`;
  const [sh] = await tx`select count(*)::int as n, count(*) filter (where expected_arrival < ${today})::int as delayed from supply.shipments where brand_id = ${brandId} and status in ('in_transit', 'partially_received')`;
  const [qc] = await tx`select count(*)::int as n from supply.inspections where brand_id = ${brandId} and status in ('awaiting', 'under_testing')`;
  const [mo] = await tx`select count(*) filter (where status in ('approved', 'materials_reserved', 'in_progress'))::int as active, count(*) filter (where status = 'quality_control')::int as qc from supply.production_orders where brand_id = ${brandId}`;
  const [tr] = await tx`select count(*)::int as n from supply.transfers where brand_id = ${brandId} and status in ('dispatched', 'partially_received')`;
  const [dm] = await tx`select count(*)::int as n from supply.damage_records where brand_id = ${brandId} and status = 'reported'`;
  const [fr] = await tx`select count(*)::int as n from supply.finance_requests where brand_id = ${brandId} and status = 'pending'`;
  const expiring = await tx`select i.sku, i.name, l.code, l.expiry_date::text as expiry, w.code as wh, sum(b.quantity)::text as qty from supply.balances b join supply.lots l on l.id = b.lot_id join supply.items i on i.id = b.item_id join supply.warehouses w on w.id = b.warehouse_id
    where b.brand_id = ${brandId} and b.quantity > 0 and l.expiry_date is not null and l.expiry_date <= ${addDays(today, 90)} group by 1, 2, 3, 4, 5 order by 4 limit 10`;
  const byWh = await tx`select w.code, w.name, w.status, round(coalesce(sum(b.quantity * coalesce(l.unit_cost_minor, i.standard_cost_minor, 0)) filter (where b.bucket <> 'damaged'), 0))::bigint as value
    from supply.warehouses w left join supply.balances b on b.warehouse_id = w.id left join supply.lots l on l.id = b.lot_id left join supply.items i on i.id = b.item_id where w.brand_id = ${brandId} group by w.id order by w.code`;
  const spend = await tx`select to_char(date_trunc('month', order_date), 'YYYY-MM') as month, sum(total_minor)::bigint as total from supply.purchase_orders where brand_id = ${brandId} and status not in ('draft', 'approval_required', 'cancelled') group by 1 order by 1`;
  return {
    items, valueTotal: value(items), valueRaw: value(byKind(['raw_material', 'ingredient'])), valuePack: value(byKind(['packaging', 'consumable'])), valueFinished: value(byKind(['finished_good', 'sample'])),
    valueKnown: items.every((i) => i.value_known), po: { open: po!.open, committed: Number(po!.committed), awaitingApproval: po!.awaiting_approval, overdueDispatch: po!.overdue_dispatch },
    shipments: { open: sh!.n, delayed: sh!.delayed }, qcPending: qc!.n, production: { active: mo!.active, qc: mo!.qc }, transfersInTransit: tr!.n, damagePending: dm!.n, financePending: fr!.n,
    expiring, byWarehouse: byWh.map((w) => ({ code: w.code as string, name: w.name as string, status: w.status as string, value: Number(w.value) })), spend: spend.map((s) => ({ month: s.month, total: Number(s.total) })),
  };
}

/** Upcoming supply calendar: dispatches, arrivals, production, payments due. */
export async function calendar(tx: Tx, brandId: string, today: string, days = 60) {
  const to = addDays(today, days);
  return tx`
    select * from (
      select expected_dispatch::text as day, 'Supplier dispatch due' as kind, number as ref, '/supply/purchase-orders/' || id as href from supply.purchase_orders where brand_id = ${brandId} and status in ('approved', 'sent', 'confirmed', 'in_production', 'ready') and expected_dispatch is not null
      union all select expected_delivery::text, 'Order delivery due', number, '/supply/purchase-orders/' || id from supply.purchase_orders where brand_id = ${brandId} and status in ${tx(OPEN_PO)} and expected_delivery is not null
      union all select expected_arrival::text, 'Shipment arrival', number, '/supply/shipments#' || number from supply.shipments where brand_id = ${brandId} and status in ('in_transit', 'partially_received') and expected_arrival is not null
      union all select expected_arrival::text, 'Transfer arrival', number, '/supply/transfers/' || id from supply.transfers where brand_id = ${brandId} and status in ('dispatched', 'partially_received') and expected_arrival is not null
      union all select planned_start::text, 'Production start', number, '/supply/production/' || id from supply.production_orders where brand_id = ${brandId} and status in ('draft', 'approved', 'materials_reserved') and planned_start is not null
      union all select planned_end::text, 'Production completion', number, '/supply/production/' || id from supply.production_orders where brand_id = ${brandId} and status in ('approved', 'materials_reserved', 'in_progress') and planned_end is not null
      union all select (order_date + payment_terms_days)::text, 'Supplier payment due (per terms)', number, '/supply/purchase-orders/' || id from supply.purchase_orders where brand_id = ${brandId} and status in ${tx(OPEN_PO)} and payment_terms_days is not null
    ) x where day <= ${to} order by day, kind`;
}

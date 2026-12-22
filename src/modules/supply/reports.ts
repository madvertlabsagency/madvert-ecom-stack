/** Supply reports as one ReportDoc model, rendered to screen, PDF, Excel and CSV by Profit's shared exporter. */
import type { Tx } from '@/core/db';
import type { ReportDoc, Row } from '@/modules/profit/report-docs';
import { q } from './qty';
import { display } from './units';
import { pipeline, replenishmentPlan, stockByWarehouse } from './insight';

export const SUPPLY_REPORTS = {
  inventory: 'Inventory summary', warehouses: 'Warehouse inventory report', valuation: 'Inventory valuation', 'purchase-orders': 'Purchase order report',
  replenishment: 'Replenishment report', expiry: 'Expiry report', damage: 'Damage and wastage report', movements: 'Stock movements', production: 'Production report',
} as const;
export type SupplyReportKey = keyof typeof SUPPLY_REPORTS;

const qty = (v: string | number, unit: string) => display(q(typeof v === 'number' ? v.toFixed(6) : v), unit as 'g');

export async function buildSupplyReport(tx: Tx, key: SupplyReportKey, a: { brandId: string; brandName: string; currency: string; today: string; isDemo: boolean }): Promise<ReportDoc> {
  const doc: ReportDoc = { key, title: SUPPLY_REPORTS[key], brand: a.brandName, periodLabel: `As of ${a.today}`, currency: a.currency, generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
    status: a.isDemo ? 'DEMO DATA' : 'Live', columns: [], rows: [], summary: [], notes: a.isDemo ? ['Demo workspace: every figure is fictional sample data.'] : [] };
  const R = (cells: Row['cells'], style?: Row['style']): Row => ({ cells, style });
  if (key === 'inventory' || key === 'valuation') {
    const p = await pipeline(tx, a.brandId);
    doc.columns = key === 'inventory'
      ? [{ label: 'SKU', kind: 'text' }, { label: 'Item', kind: 'text' }, { label: 'Type', kind: 'text' }, { label: 'Available', kind: 'text' }, { label: 'Reserved', kind: 'text' }, { label: 'Quality hold', kind: 'text' }, { label: 'Damaged', kind: 'text' }, { label: 'In transit (own)', kind: 'text' }, { label: 'Supplier in transit', kind: 'text' }, { label: 'On order', kind: 'text' }, { label: 'Value', kind: 'money' }]
      : [{ label: 'SKU', kind: 'text' }, { label: 'Item', kind: 'text' }, { label: 'Type', kind: 'text' }, { label: 'Owned quantity', kind: 'text' }, { label: 'Value at cost', kind: 'money' }];
    for (const kind of ['raw_material', 'ingredient', 'packaging', 'consumable', 'finished_good', 'sample']) {
      const rows = p.filter((x) => x.kind === kind); if (!rows.length) continue;
      doc.rows.push(R([kind.replace('_', ' ').toUpperCase(), ...Array(doc.columns.length - 1).fill(null)], 'heading'));
      for (const r of rows) doc.rows.push(R(key === 'inventory'
        ? [r.sku, r.name, r.kind, qty(r.available, r.base_unit), qty(r.reserved, r.base_unit), qty(r.quality_hold, r.base_unit), qty(r.damaged, r.base_unit), qty(r.own_in_transit, r.base_unit), qty(r.supplier_in_transit, r.base_unit), qty(r.on_order, r.base_unit), r.value_minor]
        : [r.sku, r.name, r.kind, qty(r.available + r.reserved + r.quality_hold + r.wip + r.own_in_transit, r.base_unit), r.value_minor]));
      doc.rows.push(R(['Subtotal', ...Array(doc.columns.length - 2).fill(null), rows.reduce((s, r) => s + r.value_minor, 0)], 'subtotal'));
    }
    const total = p.reduce((s, r) => s + r.value_minor, 0);
    doc.rows.push(R(['Total', ...Array(doc.columns.length - 2).fill(null), total], 'total'));
    doc.summary = [{ label: 'Inventory value', value: total, kind: 'money' }];
    doc.notes.push('Value at landed lot cost, excluding damaged stock. Quantities of different units are never added together.');
  } else if (key === 'warehouses') {
    const rows = await stockByWarehouse(tx, a.brandId);
    doc.columns = [{ label: 'Warehouse', kind: 'text' }, { label: 'SKU', kind: 'text' }, { label: 'Available', kind: 'text' }, { label: 'Reserved', kind: 'text' }, { label: 'Quality hold', kind: 'text' }, { label: 'Damaged', kind: 'text' }, { label: 'Arriving', kind: 'text' }, { label: 'Value', kind: 'money' }];
    for (const r of rows) doc.rows.push(R([r.code, r.sku, qty(r.available, r.base_unit), qty(r.reserved, r.base_unit), qty(r.quality_hold, r.base_unit), qty(r.damaged, r.base_unit), qty(r.in_transit, r.base_unit), Number(r.value)]));
  } else if (key === 'purchase-orders') {
    const rows = await tx`select p.number, s.name, p.status, p.order_date::text d, p.expected_delivery::text eta, p.total_minor from supply.purchase_orders p join supply.suppliers s on s.id = p.supplier_id where p.brand_id = ${a.brandId} order by p.order_date desc`;
    doc.columns = [{ label: 'PO', kind: 'text' }, { label: 'Supplier', kind: 'text' }, { label: 'Status', kind: 'text' }, { label: 'Ordered', kind: 'text' }, { label: 'Expected', kind: 'text' }, { label: 'Total', kind: 'money' }];
    for (const r of rows) doc.rows.push(R([r.number, r.name, r.status, r.d, r.eta, Number(r.total_minor)]));
  } else if (key === 'replenishment') {
    const plan = await replenishmentPlan(tx, a.brandId, a.today);
    doc.columns = [{ label: 'SKU', kind: 'text' }, { label: 'Status', kind: 'text' }, { label: 'Available', kind: 'text' }, { label: 'Daily need', kind: 'text' }, { label: 'Cover (days)', kind: 'number' }, { label: 'Runs out', kind: 'text' }, { label: 'Recommended', kind: 'text' }, { label: 'Order by', kind: 'text' }, { label: 'Supplier', kind: 'text' }];
    for (const r of plan) doc.rows.push(R([r.item.sku, r.status, qty(r.item.available, r.item.base_unit), qty(Math.round(r.daily * 100) / 100, r.item.base_unit), r.coverDays === null ? null : Math.floor(r.coverDays), r.stockoutDate, r.recommendQty ? qty(r.recommendQty, r.item.base_unit) : '', r.orderByDate, r.supplier?.name ?? '']));
    doc.notes.push('Forecast: weighted moving average excluding stockout days. Recommendations are advisory and never create purchase orders.');
  } else if (key === 'expiry') {
    const rows = await tx`select i.sku, l.code, w.code wh, l.expiry_date::text e, b.bucket, b.quantity::text q, i.base_unit from supply.balances b join supply.lots l on l.id = b.lot_id join supply.items i on i.id = b.item_id join supply.warehouses w on w.id = b.warehouse_id
      where b.brand_id = ${a.brandId} and b.quantity > 0 and l.expiry_date is not null order by l.expiry_date`;
    doc.columns = [{ label: 'SKU', kind: 'text' }, { label: 'Lot', kind: 'text' }, { label: 'Warehouse', kind: 'text' }, { label: 'Expiry', kind: 'text' }, { label: 'State', kind: 'text' }, { label: 'Quantity', kind: 'text' }];
    for (const r of rows) doc.rows.push(R([r.sku, r.code, r.wh, r.e, r.bucket, qty(r.q, r.base_unit)]));
  } else if (key === 'damage') {
    const rows = await tx`select d.number, i.sku, d.reason, d.status, d.quantity::text q, i.base_unit, round(d.quantity * coalesce(d.unit_cost_minor, 0))::bigint loss, d.created_at::date::text dt from supply.damage_records d join supply.items i on i.id = d.item_id where d.brand_id = ${a.brandId} order by d.created_at desc`;
    doc.columns = [{ label: 'Record', kind: 'text' }, { label: 'Date', kind: 'text' }, { label: 'SKU', kind: 'text' }, { label: 'Reason', kind: 'text' }, { label: 'Status', kind: 'text' }, { label: 'Quantity', kind: 'text' }, { label: 'Loss at cost', kind: 'money' }];
    for (const r of rows) doc.rows.push(R([r.number, r.dt, r.sku, r.reason, r.status, qty(r.q, r.base_unit), Number(r.loss)]));
  } else if (key === 'movements') {
    const rows = await tx`select m.id, m.occurred_at::text t, m.movement_type, i.sku, w.code, m.bucket, m.quantity::text q, i.base_unit, m.reason_code from supply.movements m join supply.items i on i.id = m.item_id join supply.warehouses w on w.id = m.warehouse_id where m.brand_id = ${a.brandId} order by m.id desc limit 5000`;
    doc.columns = [{ label: '#', kind: 'number' }, { label: 'When', kind: 'text' }, { label: 'Type', kind: 'text' }, { label: 'SKU', kind: 'text' }, { label: 'Warehouse', kind: 'text' }, { label: 'State', kind: 'text' }, { label: 'Change', kind: 'text' }, { label: 'Reason', kind: 'text' }];
    for (const r of rows) doc.rows.push(R([Number(r.id), r.t.slice(0, 16), r.movement_type, r.sku, r.code, r.bucket, qty(r.q, r.base_unit), r.reason_code]));
  } else if (key === 'production') {
    const rows = await tx`select o.number, i.sku, o.status, o.planned_qty::text pq, o.actual_output_qty::text aq, o.rejected_qty::text rq, o.material_cost_minor, (o.labor_minor + o.processing_minor + o.overhead_minor) as conv from supply.production_orders o join supply.items i on i.id = o.item_id where o.brand_id = ${a.brandId} order by o.created_at desc`;
    doc.columns = [{ label: 'Order', kind: 'text' }, { label: 'SKU', kind: 'text' }, { label: 'Status', kind: 'text' }, { label: 'Planned', kind: 'number' }, { label: 'Good output', kind: 'number' }, { label: 'Rejected', kind: 'number' }, { label: 'Material cost', kind: 'money' }, { label: 'Labour & processing', kind: 'money' }];
    for (const r of rows) doc.rows.push(R([r.number, r.sku, r.status, Number(r.pq), r.aq === null ? null : Number(r.aq), r.rq === null ? null : Number(r.rq), r.material_cost_minor === null ? null : Number(r.material_cost_minor), Number(r.conv)]));
  }
  return doc;
}

/** Settings, warehouses, items and suppliers. */
import { z } from 'zod';
import type { Tx } from '@/core/db';
import { q, s } from './qty';
import { pricePerBase, toBase, type BaseUnit } from './units';
import { itemOf, log } from './stock';
import type { Ctx } from './access';

const optText = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const decimal = z.string().trim().regex(/^\d+(\.\d{1,6})?$/, 'Enter a number');

export async function initializeSupply(tx: Tx, brandId: string, opts: { isDemo?: boolean; currency?: string } = {}) {
  const [b] = await tx`select currency from core.brands where id = ${brandId}`;
  await tx`insert into supply.settings (brand_id, is_demo, currency) values (${brandId}, ${opts.isDemo ?? false}, ${opts.currency ?? b?.currency ?? 'PKR'})
           on conflict (brand_id) do nothing`;
}

export const WarehouseSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,16}$/, 'Use 2-16 capital letters, digits or dashes'),
  name: z.string().trim().min(1).max(120), country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).default('PK'), city: optText(80),
  kind: z.enum(['warehouse', 'processing', 'collection_point', 'distribution']).default('warehouse'),
  status: z.enum(['active', 'planned', 'inactive']).default('active'), capacityNote: optText(300), storageRequirements: optText(300),
});
export async function createWarehouse(tx: Tx, ctx: Ctx, input: z.input<typeof WarehouseSchema>) {
  const d = WarehouseSchema.parse(input);
  const [w] = await tx`insert into supply.warehouses (brand_id, code, name, country, city, kind, status, capacity_note, storage_requirements)
    values (${ctx.brandId}, ${d.code}, ${d.name}, ${d.country}, ${d.city}, ${d.kind}, ${d.status}, ${d.capacityNote}, ${d.storageRequirements})
    on conflict (brand_id, code) do nothing returning id`;
  if (!w) throw new Error(`A warehouse with code ${d.code} already exists`);
  await log(tx, ctx, 'warehouse.created', 'warehouse', w.id, { code: d.code });
  return w.id as string;
}
export async function addLocation(tx: Tx, ctx: Ctx, warehouseId: string, l: { code: string; name: string; kind?: 'zone' | 'rack' | 'shelf' | 'bin'; purpose?: string | null; parentId?: string | null }) {
  await tx`insert into supply.locations (brand_id, warehouse_id, parent_id, kind, code, name, purpose)
    select ${ctx.brandId}, id, ${l.parentId ?? null}, ${l.kind ?? 'zone'}, ${l.code}, ${l.name}, ${l.purpose ?? null} from supply.warehouses where id = ${warehouseId} and brand_id = ${ctx.brandId}`;
}

export const ItemSchema = z.object({
  sku: z.string().trim().toUpperCase().min(1).max(80), name: z.string().trim().min(1).max(160),
  kind: z.enum(['raw_material', 'ingredient', 'packaging', 'consumable', 'finished_good', 'bundle', 'sample']),
  baseUnit: z.enum(['g', 'ml', 'pc']), category: optText(80), description: optText(1000),
  requiresQc: z.boolean().default(false), trackExpiry: z.boolean().default(false), shelfLifeDays: z.number().int().positive().optional().nullable(),
  standardCost: decimal.optional().nullable(), standardCostUnit: z.string().optional().nullable(),   // e.g. "12000" per "kg"
  specStatus: z.enum(['unverified', 'sample', 'validated']).default('unverified'),
  packs: z.array(z.object({ code: z.string().regex(/^[a-z_]{1,16}$/), name: z.string().min(1), toBase: decimal })).default([]),
});
export async function createItem(tx: Tx, ctx: Ctx, input: z.input<typeof ItemSchema>) {
  const d = ItemSchema.parse(input);
  const cost = d.standardCost ? pricePerBase(q(d.standardCost) * 100n, d.standardCostUnit ?? d.baseUnit, d.baseUnit as BaseUnit, d.packs.map((p) => ({ code: p.code, to_base: p.toBase }))) : null;
  const [r] = await tx`insert into supply.items (brand_id, sku, name, kind, base_unit, category, description, requires_qc, track_expiry, shelf_life_days, standard_cost_minor, spec_status)
    values (${ctx.brandId}, ${d.sku}, ${d.name}, ${d.kind}, ${d.baseUnit}, ${d.category}, ${d.description}, ${d.requiresQc}, ${d.trackExpiry}, ${d.shelfLifeDays ?? null}, ${cost}, ${d.specStatus})
    on conflict (brand_id, sku) do nothing returning id`;
  if (!r) throw new Error(`SKU ${d.sku} already exists`);
  for (const p of d.packs) await tx`insert into supply.item_units (item_id, brand_id, code, name, to_base) values (${r.id}, ${ctx.brandId}, ${p.code}, ${p.name}, ${p.toBase})`;
  // Link to the Madvert Profit product with the same SKU, when one exists (Profit owns product costs).
  await tx`update supply.items i set profit_product_id = p.id from profit.products p where i.id = ${r.id} and p.brand_id = i.brand_id and upper(p.sku) = i.sku`;
  await log(tx, ctx, 'item.created', 'item', r.id, { sku: d.sku, kind: d.kind });
  return r.id as string;
}

export const SupplierSchema = z.object({
  name: z.string().trim().min(1).max(160), companyName: optText(160), contactName: optText(120), phone: optText(40), email: z.string().trim().email().optional().nullable().or(z.literal('')).transform((v) => v || null),
  whatsapp: optText(40), city: optText(80), country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).default('PK'),
  paymentTermsDays: z.number().int().min(0).max(365).optional().nullable(), advancePct: decimal.optional().nullable(), certificates: optText(500), notes: optText(2000),
  isSampleProfile: z.boolean().default(false),
  vendorType: z.enum(['raw_material', 'finished_goods', 'packaging', 'manufacturing', 'transport', 'other']).default('other'),
});
/**
 * One supplier per business, however many materials it supplies. When Madvert Profit is set up for the brand the
 * supplier is linked to the Profit vendor with the same name, or a Profit vendor is created, so payables and
 * payments live in exactly one place.
 */
export async function createSupplier(tx: Tx, ctx: Ctx, input: z.input<typeof SupplierSchema>) {
  const d = SupplierSchema.parse(input);
  const [r] = await tx`insert into supply.suppliers (brand_id, name, company_name, contact_name, phone, email, whatsapp, city, country, payment_terms_days, advance_pct, certificates, notes, is_sample_profile)
    values (${ctx.brandId}, ${d.name}, ${d.companyName}, ${d.contactName}, ${d.phone}, ${d.email}, ${d.whatsapp}, ${d.city}, ${d.country}, ${d.paymentTermsDays ?? null}, ${d.advancePct ?? null}, ${d.certificates}, ${d.notes}, ${d.isSampleProfile})
    on conflict (brand_id, lower(name)) do nothing returning id`;
  if (!r) throw new Error(`A supplier called "${d.name}" already exists`);
  await linkProfitVendor(tx, ctx, r.id, d.vendorType);
  await log(tx, ctx, 'supplier.created', 'supplier', r.id, { name: d.name });
  return r.id as string;
}

export async function linkProfitVendor(tx: Tx, ctx: Ctx, supplierId: string, vendorType = 'other') {
  const [fin] = await tx`select 1 from profit.brand_settings where brand_id = ${ctx.brandId}`;
  if (!fin) return null; // Profit not set up for this brand: link later
  const [sup] = await tx`select name, contact_name, phone, email, payment_terms_days, profit_party_id from supply.suppliers where id = ${supplierId} and brand_id = ${ctx.brandId}`;
  if (!sup) throw new Error('Unknown supplier');
  if (sup.profit_party_id) return sup.profit_party_id as string;
  const { createParty } = await import('@/modules/profit/service');
  const [existing] = await tx`select id from profit.parties where brand_id = ${ctx.brandId} and kind = 'vendor' and lower(name) = lower(${sup.name})`;
  const partyId = existing?.id ?? await createParty(tx, { brandId: ctx.brandId, userId: ctx.userId }, {
    kind: 'vendor', name: sup.name, vendorType: vendorType as never, contactName: sup.contact_name, phone: sup.phone, email: sup.email ?? '', paymentTermsDays: sup.payment_terms_days,
  });
  await tx`update supply.suppliers set profit_party_id = ${partyId} where id = ${supplierId}`;
  return partyId as string;
}

export const SupplierItemSchema = z.object({
  supplierId: z.string().uuid(), itemId: z.string().uuid(), price: decimal.optional().nullable(), priceUnit: z.string().optional().nullable(), currency: z.string().regex(/^[A-Z]{3}$/).default('PKR'),
  moq: decimal.optional().nullable(), moqUnit: z.string().optional().nullable(), productionLeadDays: z.number().int().min(0).optional().nullable(), transportLeadDays: z.number().int().min(0).optional().nullable(),
  isPreferred: z.boolean().default(false), supplierSku: optText(80),
});
export async function upsertSupplierItem(tx: Tx, ctx: Ctx, input: z.input<typeof SupplierItemSchema>) {
  const d = SupplierItemSchema.parse(input);
  const it = await itemOf(tx, ctx.brandId, d.itemId);
  const [sup] = await tx`select id from supply.suppliers where id = ${d.supplierId} and brand_id = ${ctx.brandId}`;
  if (!sup) throw new Error('Unknown supplier');
  const price = d.price ? pricePerBase(q(d.price) * 100n, d.priceUnit ?? it.base_unit, it.base_unit, it.packs) : null;
  const moq = d.moq ? s(toBase(d.moq, d.moqUnit ?? it.base_unit, it.base_unit, it.packs)) : null;
  await tx`insert into supply.supplier_items (brand_id, supplier_id, item_id, supplier_sku, unit_price_minor, currency, moq, production_lead_days, transport_lead_days, is_preferred)
    values (${ctx.brandId}, ${d.supplierId}, ${d.itemId}, ${d.supplierSku}, ${price}, ${d.currency}, ${moq}, ${d.productionLeadDays ?? null}, ${d.transportLeadDays ?? null}, ${d.isPreferred})
    on conflict (supplier_id, item_id) do update set unit_price_minor = excluded.unit_price_minor, currency = excluded.currency, moq = excluded.moq,
      production_lead_days = excluded.production_lead_days, transport_lead_days = excluded.transport_lead_days, is_preferred = excluded.is_preferred, supplier_sku = excluded.supplier_sku`;
  if (price) await tx`insert into supply.supplier_prices (brand_id, supplier_id, item_id, unit_price_minor, currency, effective_date, source)
    values (${ctx.brandId}, ${d.supplierId}, ${d.itemId}, ${price}, ${d.currency}, ${ctx.today}, 'manual')`;
}

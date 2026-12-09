import type { Tx } from '@/core/db';
export const itemsList = (tx: Tx, brandId: string) => tx<{ id: string; sku: string; name: string; kind: string; base_unit: string }[]>`select id, sku, name, kind, base_unit from supply.items where brand_id = ${brandId} and is_active order by kind, sku`;
export const warehousesList = (tx: Tx, brandId: string) => tx<{ id: string; code: string; name: string; status: string; country: string }[]>`select id, code, name, status, country from supply.warehouses where brand_id = ${brandId} order by status = 'planned', code`;
export const suppliersList = (tx: Tx, brandId: string) => tx<{ id: string; name: string }[]>`select id, name from supply.suppliers where brand_id = ${brandId} and status = 'active' order by name`;

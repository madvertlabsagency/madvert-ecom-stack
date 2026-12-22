import { audit } from '@/core/audit';
import type { Tx } from '@/core/db';
import { enqueue } from '@/core/jobs';
import { getAccessToken, graphql, type StoreRow } from './client';
import { orderFieldsGql, orderFromGraphql } from './mapping';
import { upsertShopifyOrder } from './sync';

/**
 * Historical + incremental import through the GraphQL Admin API. Each job imports one page of 25 orders and
 * enqueues the next page, so a large history never exceeds serverless time limits. Without read_all_orders,
 * Shopify returns only the last 60 days (that is the authorized limit; we don't request more).
 */
export async function importOrdersPage(tx: Tx, brandId: string, storeId: string, cursor: string | null, since: string | null, orderId?: string) {
  const [st] = await tx`select id, brand_id, shop_domain, api_version, auth_mode, status from core.stores where id = ${storeId} and brand_id = ${brandId}`;
  if (!st) throw new Error('Store not found');
  const store = st as unknown as StoreRow;
  const [log] = await tx`insert into core.synchronization_logs (brand_id, integration, operation, status, details)
                          values (${brandId}, 'shopify', ${orderId ? 'order_fetch' : 'order_import'}, 'started', ${tx.json({ cursor, since } as never)}) returning id`;
  try {
    await getAccessToken(tx, store); // also records the granted scopes
    const [g] = await tx`select granted_scopes from core.stores where id = ${storeId}`;
    const fields = orderFieldsGql((g!.granted_scopes as string[]) ?? []);
    if (orderId) {
      const d = await graphql<{ order: Record<string, unknown> | null }>(tx, store, `query($id: ID!) { order(id: $id) { ${fields} } }`, { id: `gid://shopify/Order/${orderId}` });
      if (d.order) await upsertShopifyOrder(tx, brandId, storeId, orderFromGraphql(d.order));
      await tx`update core.synchronization_logs set status = 'succeeded', items_processed = ${d.order ? 1 : 0}, finished_at = now() where id = ${log!.id}`;
      return { imported: d.order ? 1 : 0 };
    }
    const query = since ? `updated_at:>='${since}'` : null;
    const d = await graphql<{ orders: { nodes: Record<string, unknown>[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }>(tx, store, `
      query($after: String, $q: String) { orders(first: 25, after: $after, query: $q, sortKey: UPDATED_AT) {
        nodes { ${fields} } pageInfo { hasNextPage endCursor } } }`, { after: cursor, q: query });
    let ok = 0, failed = 0;
    for (const node of d.orders.nodes) {
      try {
        await tx.savepoint((sp) => upsertShopifyOrder(sp, brandId, storeId, orderFromGraphql(node)));
        ok++;
      } catch { failed++; }
    }
    if (d.orders.pageInfo.hasNextPage) {
      await enqueue(tx, 'shopify.import_orders', { storeId, cursor: d.orders.pageInfo.endCursor, since }, { brandId, idempotencyKey: `import:${storeId}:${since}:${d.orders.pageInfo.endCursor}`, priority: 120 });
    } else {
      await tx`update core.stores set last_order_sync_at = now() where id = ${storeId}`;
      if (ok) {
        await enqueue(tx, 'customers.sync', {}, { brandId, idempotencyKey: `customers:${log!.id}`, priority: 130 });
        await enqueue(tx, 'profit.shopify_sales', {}, { brandId, idempotencyKey: `sales:${log!.id}`, priority: 130 });
        await enqueue(tx, 'supply.order_stock', {}, { brandId, idempotencyKey: `stock:${log!.id}`, priority: 130 });
      }
    }
    // The 15-minute check usually finds nothing; don't fill the log with empty runs.
    if (!d.orders.nodes.length) await tx`delete from core.synchronization_logs where id = ${log!.id}`;
    else await tx`update core.synchronization_logs set status = ${failed ? 'partial' : 'succeeded'}, items_processed = ${ok}, items_failed = ${failed}, finished_at = now() where id = ${log!.id}`;
    return { imported: ok, failed, more: d.orders.pageInfo.hasNextPage };
  } catch (err) {
    await tx`update core.synchronization_logs set status = 'failed', message = ${(err as Error).message.slice(0, 500)}, finished_at = now() where id = ${log!.id}`;
    throw err;
  }
}

/** Connection test: proves the credentials work by reading the shop. Never marks verified without it. */
export async function verifyStore(tx: Tx, brandId: string, storeId: string): Promise<{ ok: boolean; message: string }> {
  const [st] = await tx`select id, brand_id, shop_domain, api_version, auth_mode from core.stores where id = ${storeId} and brand_id = ${brandId}`;
  if (!st) return { ok: false, message: 'Store not found' };
  try {
    const d = await graphql<{ shop: { name: string; myshopifyDomain: string } }>(tx, st as unknown as StoreRow, `{ shop { name myshopifyDomain } }`);
    if (d.shop.myshopifyDomain !== st.shop_domain) throw new Error(`Token belongs to ${d.shop.myshopifyDomain}`);
    await tx`update core.stores set status = 'verified', verified_at = now(), last_error = null, display_name = ${d.shop.name} where id = ${storeId}`;
    await tx`insert into core.synchronization_logs (brand_id, integration, operation, status, message, finished_at)
             values (${brandId}, 'shopify', 'verify', 'succeeded', ${`Connected to ${d.shop.name}`}, now())`;
    await audit(tx, { brandId, action: 'store.verified', entityType: 'store', entityId: storeId, details: { shop: st.shop_domain } });
    return { ok: true, message: `Connected to ${d.shop.name}` };
  } catch (err) {
    const msg = (err as Error).message.slice(0, 300);
    await tx`update core.stores set status = 'error', last_error = ${msg} where id = ${storeId}`;
    await tx`insert into core.synchronization_logs (brand_id, integration, operation, status, message, finished_at)
             values (${brandId}, 'shopify', 'verify', 'failed', ${msg}, now())`;
    return { ok: false, message: msg };
  }
}

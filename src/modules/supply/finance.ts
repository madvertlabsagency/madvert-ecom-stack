/**
 * Requests to Madvert Profit (contract `supply.finance.v1`, docs/supply/MADVERT_PROFIT_INTEGRATION.md).
 * Supply never writes the ledger. It records a request; a finance user sends it to Profit, which creates the
 * document through its own service functions (pending approval in Profit), so Profit stays the only ledger.
 */
import type { Tx } from '@/core/db';
import { log } from './stock';
import type { Ctx } from './access';

export type FinanceKind = 'purchase_commitment' | 'goods_received' | 'production_cost' | 'write_off' | 'supplier_payment';

export async function requestFinance(tx: Tx, ctx: Ctx, r: { kind: FinanceKind; status?: 'pending' | 'informational'; key: string; supplierId?: string | null; amountMinor: number; currency: string; occurredOn: string; sourceType: string; sourceId: string; payload: Record<string, unknown> }) {
  const [row] = await tx`insert into supply.finance_requests (brand_id, kind, status, idempotency_key, supplier_id, amount_minor, currency, occurred_on, source_type, source_id, payload, created_by)
    values (${ctx.brandId}, ${r.kind}, ${r.status ?? 'pending'}, ${r.key}, ${r.supplierId ?? null}, ${r.amountMinor}, ${r.currency}, ${r.occurredOn}, ${r.sourceType}, ${r.sourceId},
            ${tx.json({ contract: 'supply.finance.v1', ...r.payload } as never)}, ${ctx.userId})
    on conflict (brand_id, idempotency_key) do nothing returning id`;
  return (row?.id as string) ?? null;
}

const CATEGORY_FOR_KIND: Record<string, string> = { raw_material: 'raw_materials', ingredient: 'raw_materials', packaging: 'packaging_stock', consumable: 'packaging_stock', finished_good: 'finished_goods', bundle: 'finished_goods', sample: 'finished_goods' };

/**
 * Sends a goods-received request to Profit as a supplier bill awaiting approval in Profit (approvalStatus 'pending'),
 * with idempotency key `supply:<request id>` so a retry can never create a second bill. Other kinds are recorded
 * for Profit to pick up once it has a matching posting template (see the integration doc).
 */
export async function sendToProfit(tx: Tx, ctx: Ctx, requestId: string): Promise<string> {
  const [r] = await tx`select * from supply.finance_requests where id = ${requestId} and brand_id = ${ctx.brandId} for update`;
  if (!r) throw new Error('Unknown request');
  if (r.status !== 'pending') throw new Error(`This request is ${r.status}`);
  if (r.kind !== 'goods_received') throw new Error('Madvert Profit does not accept this kind of request yet. It stays pending until Profit adds the posting template.');
  const [fin] = await tx`select reporting_currency from profit.brand_settings where brand_id = ${ctx.brandId}`;
  if (!fin) throw new Error('Set up Madvert Profit for this brand first');
  const [sup] = await tx`select id, name, profit_party_id from supply.suppliers where id = ${r.supplier_id}`;
  const { linkProfitVendor } = await import('./catalog');
  const partyId = sup?.profit_party_id ?? (sup ? await linkProfitVendor(tx, ctx, sup.id) : null);
  const cats = await tx`select id, key from profit.categories where brand_id = ${ctx.brandId} and key in ('raw_materials', 'packaging_stock', 'finished_goods')`;
  const cat = new Map(cats.map((c) => [c.key as string, c.id as string]));
  const lines = (r.payload.lines as { item: string; sku: string; kind: string; qty: string; amount_minor: number }[]).map((l) => {
    const categoryId = cat.get(CATEGORY_FOR_KIND[l.kind] ?? 'raw_materials');
    if (!categoryId) throw new Error('Profit is missing its inventory categories');
    return { categoryId, amountMinor: l.amount_minor, description: `${l.sku} ${l.item} × ${l.qty}` };
  });
  const { recordBill } = await import('@/modules/profit/service');
  const txnId = await recordBill(tx, { brandId: ctx.brandId, userId: ctx.userId, today: ctx.today }, {
    date: r.occurred_on instanceof Date ? r.occurred_on.toISOString().slice(0, 10) : String(r.occurred_on), vendorId: partyId, lines, paymentStatus: 'unpaid',
    reference: `${r.payload.grn_number} / ${r.payload.po_number}`, notes: `From Madvert Supply ${r.payload.grn_number}. Goods received, not a payment.`,
    idempotencyKey: `supply:${r.id}`, approvalStatus: 'pending',
  });
  await tx`update supply.finance_requests set status = 'sent', profit_transaction_id = ${txnId}, decided_by = ${ctx.userId}, decided_at = now() where id = ${r.id}`;
  await log(tx, ctx, 'finance.sent', 'finance_request', r.id, { profit_transaction_id: txnId });
  return txnId;
}

/** Status in Profit decides: posted -> accepted, void -> rejected. Read-only check, safe to run any time. */
export async function refreshFinanceStatuses(tx: Tx, brandId: string) {
  await tx`update supply.finance_requests r set status = case when t.status = 'posted' then 'accepted' when t.status = 'void' then 'rejected' else r.status end
    from profit.transactions t where r.brand_id = ${brandId} and r.profit_transaction_id = t.id and r.status = 'sent' and t.status in ('posted', 'void')`;
}

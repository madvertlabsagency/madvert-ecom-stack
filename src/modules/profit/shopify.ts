/**
 * Books Shopify orders as sales. Track imports the orders (one Shopify connection); this reads them and posts through
 * the normal sale template, so nothing here writes the ledger directly.
 *  - One sale per order, on the order date (accrual basis), owed by "Shopify customers" until a payment is recorded:
 *    Shopify does not say which of our bank accounts the money reached.
 *  - An edited order, or a product cost that was missing and has since been entered, replaces the sale: the old one is
 *    voided (reversed) and a new one posted. A cancelled order voids it.
 *  - A person's decision wins: a sale recorded by hand for the same order, a sale a person voided, a sale with payments or returns
 *    against it and a closed period are left alone and counted for review.
 */
import type { Tx } from '@/core/db';
import { parseMoney } from './money';
import { isoDate, recordSale, unitCostAsOf, voidTransaction, type Ctx } from './service';

export interface OrderAmounts {
  total: string; shipping: string; tax: string; taxesIncluded: boolean;
  lines: { title: string; sku: string | null; variantId: string | null; quantity: number; unitPrice: string; discountedUnitPrice: string }[];
}
export interface ShopifySaleLine { title: string; sku: string | null; variantId: string | null; quantity: number; unitPriceMinor: number; discountMinor: number; taxMinor: number }

/** Shopify's figures as sale lines. Throws when they do not add up to the order total: a person must look at it. */
export function saleFromAmounts(a: OrderAmounts): { lines: ShopifySaleLine[]; shippingMinor: number; totalMinor: number } {
  const total = parseMoney(a.total), shipping = parseMoney(a.shipping), tax = parseMoney(a.tax);
  if (a.taxesIncluded && tax > 0) throw new Error('prices include tax');
  const lines = a.lines.filter((l) => l.quantity > 0).map((l) => ({ title: l.title, sku: l.sku, variantId: l.variantId, quantity: l.quantity, unitPriceMinor: parseMoney(l.unitPrice),
    discountMinor: (parseMoney(l.unitPrice) - parseMoney(l.discountedUnitPrice)) * l.quantity, taxMinor: 0 }));
  if (lines.length) lines[0]!.taxMinor = tax;
  // A discount split over several units can leave a few paisa of rounding; anything larger is a real difference.
  const diff = lines.reduce((s, l) => s + l.unitPriceMinor * l.quantity - l.discountMinor, 0) + shipping + tax - total;
  const units = lines.reduce((s, l) => s + l.quantity, 0);
  const fix = lines.find((l) => l.discountMinor > 0 && l.discountMinor + diff >= 0);
  if (diff !== 0) {
    if (!fix || Math.abs(diff) > units) throw new Error('the amounts do not add up to the order total');
    fix.discountMinor += diff;
  }
  return { lines, shippingMinor: shipping, totalMinor: total };
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const CUSTOMER = 'Shopify customers';
const VOID_PREFIX = 'Shopify: ';

export interface ShopifySalesResult { recorded: number; replaced: number; voided: number; unchanged: number; review: { order: string; why: string }[] }

export async function syncShopifySales(tx: Tx, brandId: string, today: string): Promise<ShopifySalesResult | 'skipped'> {
  const [st] = await tx`select reporting_currency, books_locked_through from profit.brand_settings where brand_id = ${brandId}`;
  if (!st) return 'skipped';
  await tx`select pg_advisory_xact_lock(hashtextextended(${'profit.shopify:' + brandId}, 0))`;
  const locked = st.books_locked_through ? isoDate(st.books_locked_through) : null;
  const ctx: Ctx = { brandId, userId: null, today };
  const res: ShopifySalesResult = { recorded: 0, replaced: 0, voided: 0, unchanged: 0, review: [] };

  const products = await tx`select id, sku, name, shopify_variant_id from profit.products where brand_id = ${brandId} and not is_archived`;
  const productFor = (l: ShopifySaleLine) => (products.find((p) => l.variantId && p.shopify_variant_id === l.variantId)
    ?? products.find((p) => l.sku && norm(p.sku) === norm(l.sku)) ?? products.find((p) => norm(p.name) === norm(l.title)))?.id as string | undefined;

  const orders = await tx`
    select o.external_id, o.order_number, o.currency, o.amounts, o.order_status, (o.placed_at at time zone coalesce(b.timezone, 'Asia/Karachi'))::date::text as day
      from track.orders o join core.brands b on b.id = o.brand_id
     where o.brand_id = ${brandId} and o.source = 'shopify' and not o.is_demo and o.amounts is not null order by o.placed_at, o.order_number`;
  const past = await tx`
    select t.id, t.source_ref, t.status, t.void_reason, t.details,
           (select count(*) from profit.transaction_lines l where l.transaction_id = t.id and l.unit_cost_minor is null)::int as missing
      from profit.transactions t where t.brand_id = ${brandId} and t.kind = 'sale' and t.source_system = 'shopify' order by t.created_at`;
  const manual = new Set((await tx`select external_order_ref from profit.transactions where brand_id = ${brandId} and kind = 'sale' and status <> 'void' and source_system <> 'shopify' and external_order_ref is not null`)
    .map((r) => norm(r.external_order_ref).replace(/^#/, '')));

  for (const o of orders) {
    const ref = `order:${o.external_id}`, name = o.order_number as string;
    const history = past.filter((p) => p.source_ref === ref), last = history.at(-1);
    const live = last && last.status !== 'void' ? last : null;
    try {
      if (last && !live && !String(last.void_reason ?? '').startsWith(VOID_PREFIX)) { res.unchanged++; continue; } // a person removed it
      if (manual.has(norm(name).replace(/^#/, ''))) { res.unchanged++; continue; }
      const cancelled = o.order_status === 'cancelled';
      const want = cancelled ? null : saleFromAmounts(o.amounts as OrderAmounts);
      const empty = !want || want.lines.length === 0 || want.totalMinor === 0;
      if (empty && !live) { res.unchanged++; continue; }
      const lines: (ShopifySaleLine & { productId: string | null; costKnown: boolean })[] = [];
      for (const l of want?.lines ?? []) {
        const productId = productFor(l) ?? null;
        lines.push({ ...l, productId, costKnown: productId ? (await unitCostAsOf(tx, brandId, productId, o.day)) !== null : false });
      }
      const print = JSON.stringify([o.day, want?.shippingMinor, lines.map((l) => [l.title, l.quantity, l.unitPriceMinor, l.discountMinor, l.taxMinor])]);
      const costArrived = live && lines.filter((l) => !l.costKnown).length < live.missing;
      if (!empty && live && live.details?.shopify === print && !costArrived) { res.unchanged++; continue; }
      if (o.currency && String(o.currency).trim() !== String(st.reporting_currency).trim()) throw new Error(`the order is in ${o.currency}`);
      if (locked && o.day <= locked) throw new Error(`the books are closed through ${locked}`);

      await tx.savepoint(async (sp) => {
        if (live) await voidTransaction(sp, ctx, live.id, `${VOID_PREFIX}${cancelled ? 'order cancelled' : empty ? 'order is now zero' : costArrived && live.details?.shopify === print ? 'product cost entered' : 'order changed'}`, today);
        if (empty) return;
        const id = await recordSale(sp, ctx, {
          date: o.day, channel: 'shopify', customerName: CUSTOMER, externalOrderRef: name, sourceSystem: 'shopify', sourceRef: ref, idempotencyKey: `shopify:${o.external_id}:${history.length}`,
          shippingMinor: want.shippingMinor, lines: lines.map((l) => ({ productId: l.productId, description: l.title.slice(0, 200), quantity: String(l.quantity), unitPriceMinor: l.unitPriceMinor, discountMinor: l.discountMinor, taxMinor: l.taxMinor })),
        });
        await sp`update profit.transactions set details = details || ${sp.json({ shopify: print } as never)} where id = ${id}`;
      });
      if (empty) res.voided++; else if (live) res.replaced++; else res.recorded++;
    } catch (e) { res.review.push({ order: name, why: (e as Error).message.slice(0, 200) }); }
  }
  return res;
}

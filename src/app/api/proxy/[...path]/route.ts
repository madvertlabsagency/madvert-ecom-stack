import { NextResponse } from 'next/server';
import { asSystem } from '@/core/db';
import { verifyProxySignature } from '@/modules/track/shopify/hmac';
import { lookupOrder, viewByToken } from '@/modules/track/public';
import { findShop, isLeanMode } from '@/modules/track/lean/config';
import { leanLookup, leanView } from '@/modules/track/lean/view';
import { codCode, codOrder, codStart } from '@/modules/track/lean/cod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Storefront API behind the Shopify App Proxy:
 *   https://earthlyelementals.pk/apps/track/lookup   POST {order, contact}
 *   https://earthlyelementals.pk/apps/track/view     POST {token}
 *   https://earthlyelementals.pk/apps/track/cod/{start,code,order}   POST: the store's own COD order form (docs/COD_FORM.md)
 * Shopify signs every proxied request; we verify the signature and resolve the brand from the `shop` parameter.
 * Responses are never cached or indexed.
 */
const headers = { 'Cache-Control': 'no-store, private', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const fail = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status, headers });

/** Lean mode (MT_MODE=lean): no database; each store's own app secret verifies the proxy call, data comes live from Shopify. */
async function handleLean(req: Request, path: string[]) {
  const url = new URL(req.url);
  const shop = findShop(url.searchParams.get('shop') ?? '');
  if (!shop || !verifyProxySignature(url.searchParams, shop.clientSecret)) return fail(401, 'unauthorized');
  const customerId = url.searchParams.get('logged_in_customer_id') || null;
  const ip = req.headers.get('x-shopify-client-ip')?.trim() || (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || null;
  const action = path.join('/');
  if (action === 'ping') return NextResponse.json({ ok: true }, { headers });
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) as Record<string, unknown>; } catch { return fail(400, 'invalid'); }
  try {
    if (action === 'cod/start') return NextResponse.json(codStart(shop, ip), { headers });
    if (action === 'cod/code') return NextResponse.json(await codCode(shop, body, ip), { headers });
    if (action === 'cod/order') {
      const r = await codOrder(shop, body, ip);
      return NextResponse.json(r, { status: r.ok ? 200 : r.error === 'invalid' ? 400 : r.error === 'limit' ? 429 : 409, headers });
    }
    const out = action === 'lookup' ? await leanLookup(shop, body, ip, customerId)
      : action === 'view' ? await leanView(shop, String(body.token ?? ''), ip)
      : ({ ok: false, error: 'not_found' } as const);
    if (!out.ok) return fail(out.error === 'rate_limited' ? 429 : out.error === 'invalid' ? 400 : 404, out.error);
    return NextResponse.json({ ok: true, view: out.view }, { headers });
  } catch (e) {
    console.error('lean proxy', shop.shop, action, e instanceof Error ? e.message : e);
    // Shopify replaces a 5xx answer with the store's HTML error page; the order form needs to read ours.
    return fail(action.startsWith('cod/') ? 409 : 502, 'unavailable');
  }
}

async function handle(req: Request, path: string[]) {
  if (isLeanMode()) return handleLean(req, path);
  const url = new URL(req.url);
  if (!verifyProxySignature(url.searchParams, process.env.SHOPIFY_CLIENT_SECRET ?? '')) return fail(401, 'unauthorized');
  const shop = (url.searchParams.get('shop') ?? '').toLowerCase();
  const customerId = url.searchParams.get('logged_in_customer_id') || null;
  // Shopify's proxy does not reliably pass the shopper's IP (X-Shopify-Client-IP is sometimes missing and
  // X-Forwarded-For can be Shopify's own address). Without a trustworthy IP the per-IP limit becomes a shared,
  // higher ceiling and the per-order limit does the real work.
  const ip = req.headers.get('x-shopify-client-ip')?.trim() || (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || null;
  const action = path.join('/');

  if (action === 'ping') return NextResponse.json({ ok: true }, { headers });
  if (req.method !== 'POST') return fail(405, 'method_not_allowed');
  let body: Record<string, unknown> = {};
  try { body = (await req.json()) as Record<string, unknown>; } catch { return fail(400, 'invalid'); }

  const out = await asSystem(async (tx) => {
    const [store] = await tx`select brand_id from core.stores where shop_domain = ${shop} and status <> 'disabled'`;
    if (!store) return { ok: false as const, error: 'not_found' as const };
    if (action === 'lookup') return lookupOrder(tx, store.brand_id, body, ip, customerId);
    if (action === 'view') return viewByToken(tx, store.brand_id, String(body.token ?? ''), ip);
    return { ok: false as const, error: 'not_found' as const };
  });
  if (!out.ok) return fail(out.error === 'rate_limited' ? 429 : out.error === 'invalid' ? 400 : 404, out.error);
  return NextResponse.json({ ok: true, view: out.view }, { headers });
}

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) { return handle(req, (await ctx.params).path); }
export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) { return handle(req, (await ctx.params).path); }

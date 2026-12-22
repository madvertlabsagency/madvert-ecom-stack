import { z } from 'zod';

/**
 * Lean mode (MT_MODE=lean): the customer tracking page reads orders live from Shopify. No database.
 *
 * Stores are configured in env, one entry per client store, each with its own Dev Dashboard app:
 *   MT_LEAN_SHOPS='[{"shop":"r0ep6h-9p.myshopify.com","clientId":"…","clientSecret":"…","brand":"Earthly Elementals",
 *                    "supportEmail":"…","supportWhatsapp":"+92…","storefrontUrl":"https://earthlyelementals.pk"}]'
 * or, for a single store, SHOPIFY_SHOP + SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (+ MT_BRAND_NAME).
 * The client secret verifies that App Proxy calls really come from that store's Shopify, and gets its API token.
 */
const Shop = z.object({
  shop: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  brand: z.string().default(''),
  supportEmail: z.string().nullable().optional(),
  supportPhone: z.string().nullable().optional(),
  supportWhatsapp: z.string().nullable().optional(),
  supportUrl: z.string().nullable().optional(),
  storefrontUrl: z.string().nullable().optional(),
  apiVersion: z.string().default('2026-10'),
  /** InstaWorld Merchant API v2 key (portal → API Access). Optional: without it tracking comes from Shopify only. */
  instaApiKey: z.string().min(1).nullable().optional(),
  /** Klaviyo private API key with events:write. Optional: without it no courier events go to Klaviyo. */
  klaviyoPrivateKey: z.string().min(1).nullable().optional(),
  /** Customer tracking page used in Klaviyo links; defaults to storefrontUrl + /pages/tracking. */
  trackingPageUrl: z.string().url().nullable().optional(),
});
export type LeanShop = z.infer<typeof Shop>;

export const isLeanMode = () => process.env.MT_MODE === 'lean';

let cache: { raw: string; shops: LeanShop[] } | null = null;
export function leanShops(): LeanShop[] {
  const raw = `${process.env.MT_LEAN_SHOPS ?? ''}|${process.env.SHOPIFY_SHOP ?? ''}|${process.env.SHOPIFY_CLIENT_ID ?? ''}|${process.env.INSTA_API_KEY ?? ''}|${process.env.KLAVIYO_PRIVATE_KEY ?? ''}|${process.env.MT_STOREFRONT_URL ?? ''}|${process.env.MT_TRACKING_PAGE_URL ?? ''}`;
  if (cache?.raw === raw) return cache.shops;
  const list: unknown[] = [];
  if (process.env.MT_LEAN_SHOPS) list.push(...(JSON.parse(process.env.MT_LEAN_SHOPS) as unknown[]));
  if (process.env.SHOPIFY_SHOP && process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET) {
    list.push({ shop: process.env.SHOPIFY_SHOP, clientId: process.env.SHOPIFY_CLIENT_ID, clientSecret: process.env.SHOPIFY_CLIENT_SECRET,
      brand: process.env.MT_BRAND_NAME ?? '', instaApiKey: process.env.INSTA_API_KEY || null,
      klaviyoPrivateKey: process.env.KLAVIYO_PRIVATE_KEY || null, storefrontUrl: process.env.MT_STOREFRONT_URL || null,
      trackingPageUrl: process.env.MT_TRACKING_PAGE_URL || null, apiVersion: process.env.SHOPIFY_API_VERSION ?? '2026-10' });
  }
  const shops = list.map((s) => Shop.parse(s));
  cache = { raw, shops };
  return shops;
}
export const findShop = (shop: string) => leanShops().find((s) => s.shop === shop.toLowerCase()) ?? null;

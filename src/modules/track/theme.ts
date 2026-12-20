import { z } from 'zod';
import type { Tx } from '@/core/db';

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/).or(z.literal(''));
const safeUrl = z.string().url().refine((u) => u.startsWith('https://') || u.startsWith('/'), 'https or relative only').or(z.literal(''));
const text = (max: number) => z.string().max(max).transform((s) => s.replace(/[<>]/g, ''));

/**
 * Tracking page designer settings. Plain values only (no HTML, no scripts); everything is escaped where
 * rendered. Empty colours mean "inherit the storefront theme" (Earthly Elementals uses its Shopify theme).
 */
export const ThemeSettings = z.object({
  logo_url: safeUrl.default(''),
  favicon_url: safeUrl.default(''),
  primary_color: color.default(''),
  secondary_color: color.default(''),
  background_color: color.default(''),
  font: z.enum(['storefront', 'system', 'serif']).default('storefront'),
  header_layout: z.enum(['storefront', 'centered', 'left']).default('storefront'),
  progress_style: z.enum(['steps', 'bar']).default('steps'),
  show_support: z.boolean().default(true),
  support_label: text(40).default('Contact support'),
  footer_note: text(200).default(''),
  storefront_link_label: text(40).default('Continue shopping'),
  show_return_policy: z.boolean().default(true),
  banner_text: text(160).default(''),
  banner_url: safeUrl.default(''),
  show_recommendations: z.boolean().default(true),
  recommendations_title: text(60).default('You may also like'),
  delivery_message: text(300).default(''),
  exception_message: text(300).default('There is an issue with this delivery. Our team is on it and will contact you if we need anything.'),
  language: z.enum(['en', 'ur']).default('en'),
  show_powered_by: z.boolean().default(false),
});
export type ThemeSettingsT = z.infer<typeof ThemeSettings>;

export async function publishedTheme(tx: Tx, brandId: string): Promise<ThemeSettingsT> {
  const [r] = await tx`select published from track.brand_themes where brand_id = ${brandId}`;
  const parsed = ThemeSettings.safeParse(r?.published ?? {});
  return parsed.success ? parsed.data : ThemeSettings.parse({});
}

export async function draftTheme(tx: Tx, brandId: string): Promise<ThemeSettingsT> {
  const [r] = await tx`select draft, published from track.brand_themes where brand_id = ${brandId}`;
  const parsed = ThemeSettings.safeParse(r?.draft && Object.keys(r.draft).length ? r.draft : r?.published ?? {});
  return parsed.success ? parsed.data : ThemeSettings.parse({});
}

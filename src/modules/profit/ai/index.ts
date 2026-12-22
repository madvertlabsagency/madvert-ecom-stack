import 'server-only';
import type { Tx } from '@/core/db';
import { anthropicProvider } from './anthropic';
import type { ExtractionProvider } from './types';

export { costMicros } from './pricing';

/** Cheaper model for extraction and categorisation; configurable. */
export const extractionModel = () => process.env.PROFIT_AI_EXTRACTION_MODEL || 'claude-haiku-5-5';

/** Returns a provider only when AI is switched on for the brand, a key is configured and the monthly budget allows. */
export async function extractionProvider(tx: Tx, brandId: string): Promise<{ provider: ExtractionProvider | null; reason: string | null }> {
  const [s] = await tx`select ai_enabled, ai_monthly_budget_minor from profit.brand_settings where brand_id = ${brandId}`;
  if (!s?.ai_enabled) return { provider: null, reason: 'AI is switched off for this brand (Settings).' };
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { provider: null, reason: 'No AI API key is configured on the server (ANTHROPIC_API_KEY).' };
  if (s.ai_monthly_budget_minor === null) return { provider: null, reason: 'Set a monthly AI budget in Settings first.' };
  const [u] = await tx`select coalesce(sum(cost_usd_micros), 0)::bigint as spent from profit.ai_usage where brand_id = ${brandId} and created_at >= date_trunc('month', now())`;
  if (Number(u!.spent) >= Number(s.ai_monthly_budget_minor) * 10_000) return { provider: null, reason: 'This month’s AI budget is used up.' };
  return { provider: anthropicProvider(key, extractionModel()), reason: null };
}

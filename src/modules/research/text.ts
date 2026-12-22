/**
 * Text utilities for research: duplicate keys, personal-data masking, voice-of-customer theme tagging and claim flags.
 * Deterministic keyword rules (English, Urdu script and Roman Urdu). They tag; people decide what a theme means.
 */
import { createHash } from 'node:crypto';

export const nameKey = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim().replace(/\s+/g, ' ');
const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'for', 'with', 'pure', 'premium', 'organic', 'natural']);
const tokens = (s: string) => new Set(nameKey(s).split(' ').filter((t) => t && !STOP.has(t)).map((t) => t.replace(/s$/, '')));
/** Token Jaccard similarity (0..1) of two product names, ignoring filler words and plurals. */
export function similarity(a: string, b: string) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}
export function likelyDuplicates<T extends { name: string }>(name: string, existing: T[], threshold = 0.6): T[] {
  return existing.filter((e) => nameKey(e.name) === nameKey(name) || similarity(e.name, name) >= threshold);
}

/** Host without www, lowercased; null when not a URL. */
export function domainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try { const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); return u.hostname.toLowerCase().replace(/^www\./, '') || null; } catch { return null; }
}
/** Only http(s) URLs are stored as links (no javascript:, data:, file:). */
export function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try { const u = new URL(url.trim()); return ['http:', 'https:'].includes(u.protocol) ? u.toString() : null; } catch { return null; }
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/g;
const HANDLE = /(^|\s)@[A-Za-z0-9_.]{2,30}/g;
const ORDER = /#\s?\d{4,}/g;
/** Masks emails, phone numbers, @handles and order numbers. Reviewer names are never stored at all. */
export function maskPii(text: string): string {
  return text.replace(EMAIL, '[email removed]').replace(PHONE, '[phone removed]').replace(HANDLE, '$1[handle removed]').replace(ORDER, '[order no. removed]');
}
export const textHash = (s: string) => createHash('sha256').update(nameKey(s)).digest('hex').slice(0, 40);

/** Theme taxonomy for voice of customer. Order matters only for display. */
export const THEMES: { key: string; label: string; group: 'pain' | 'motivation' | 'objection' | 'experience' | 'positive'; words: RegExp }[] = [
  { key: 'taste', label: 'Taste', group: 'experience', words: /\b(taste|tastes|bitter|flavou?r|mazay?|kar[waw]a|kadwa|zaiq[ae])\b|ذائق|کڑو/i },
  { key: 'smell', label: 'Smell', group: 'experience', words: /\b(smell|smells|odou?r|stinks?|badbu|bu aati)\b|بو/i },
  { key: 'spoon', label: 'Spoon / applicator', group: 'pain', words: /\b(spoon|scoop|applicator|chamach|chammach|measur(e|ing))\b|چمچ/i },
  { key: 'leakage', label: 'Leakage / melting', group: 'pain', words: /\b(leak|leaked|leaking|melt|melted|sticky|spill|beh gaya)\b/i },
  { key: 'packaging', label: 'Packaging', group: 'experience', words: /\b(packag|jar|lid|seal|box|bottle|pouch|dabba|dibba)\w*/i },
  { key: 'quality', label: 'Quality / consistency', group: 'pain', words: /\b(quality|consisten|texture|hard|dry|crystal|clump|lumps?|fake|nakli|purity|pure)\w*/i },
  { key: 'authenticity', label: 'Authenticity / trust', group: 'objection', words: /\b(authentic|genuine|real|asli|original|lab test|tested|certif|coa|trust|bharosa|scam)\w*/i },
  { key: 'shipping', label: 'Delivery and shipping', group: 'experience', words: /\b(deliver|shipping|courier|late|delay|arrived|rider|parcel|tcs|leopards?)\w*/i },
  { key: 'price', label: 'Price / value', group: 'objection', words: /\b(price|expensive|cheap|costly|mehnga|mehenga|sasta|value|worth|discount|paisa)\w*/i },
  { key: 'usability', label: 'Ease of use', group: 'pain', words: /\b(easy|difficult|hard to|dissolve|mix|convenient|routine|use daily|daily use)\w*/i },
  { key: 'results_expectation', label: 'Expectations about results', group: 'objection', words: /\b(no (effect|result|difference)|didn'?t work|not work|koi farq|asar nahi|results?|effect)\b/i },
  { key: 'energy_routine', label: 'Daily routine / energy (customer words)', group: 'motivation', words: /\b(energy|stamina|tired|fatigue|morning|workout|gym|taqat|routine)\b/i },
  { key: 'gifting', label: 'Gifting', group: 'motivation', words: /\b(gift|gifted|present|tohfa)\w*/i },
  { key: 'repeat', label: 'Repeat purchase', group: 'positive', words: /\b(reorder|re-order|second (jar|time|order)|again|repeat|dobara|subscribe)\w*/i },
  { key: 'safety_concern', label: 'Safety concern', group: 'objection', words: /\b(side effects?|safe|safety|allerg|heavy metals?|lead|pregnan|doctor|reaction)\w*/i },
  { key: 'customer_service', label: 'Customer service', group: 'experience', words: /\b(support|service|response|replied|whatsapp|refund|return|exchange)\w*/i },
];
export function tagThemes(text: string): string[] { return THEMES.filter((t) => t.words.test(text)).map((t) => t.key); }
export const themeLabel = (k: string) => THEMES.find((t) => t.key === k)?.label ?? k;
export function sentimentFrom(rating: number | null | undefined): 'positive' | 'neutral' | 'negative' | null {
  if (!rating) return null; return rating >= 4 ? 'positive' : rating === 3 ? 'neutral' : 'negative';
}

/** Frequency analysis with representative verbatim evidence and an explicit sample-size caveat. */
export function themeFrequency(rows: { id: string; text: string; themes: string[]; sentiment: string | null; scope: string }[]) {
  const n = rows.length;
  const map = new Map<string, { key: string; label: string; count: number; negative: number; examples: { id: string; text: string }[] }>();
  for (const r of rows) for (const k of r.themes) {
    const e = map.get(k) ?? { key: k, label: themeLabel(k), count: 0, negative: 0, examples: [] };
    e.count++; if (r.sentiment === 'negative') e.negative++;
    if (e.examples.length < 3) e.examples.push({ id: r.id, text: r.text.length > 220 ? `${r.text.slice(0, 217)}…` : r.text });
    map.set(k, e);
  }
  const themes = [...map.values()].map((t) => ({ ...t, share: n ? t.count / n : 0 })).sort((a, b) => b.count - a.count);
  const caveat = n < 100 ? `Based on ${n} observation${n === 1 ? '' : 's'}: a small sample. Treat shares as signals to investigate, not as market-wide percentages.` : `Based on ${n} observations from the sources listed; not a representative market survey.`;
  return { n, themes, caveat };
}

/** Health-claim words that must never reach marketing without a qualified compliance review (Growth rule 29). */
const CLAIM = /\b(cures?|cured|treats?|treatment|heals?|prevents?|disease|diabetes|cancer|blood pressure|testosterone|fertility|erectile|libido|weight loss|detox|immunity booster|boosts? immunity|clinically proven|guarantee[ds]?|100% (safe|effective)|miracle|no side effects)\b/i;
export function claimFlags(text: string | null | undefined): string[] {
  if (!text) return [];
  const out = new Set<string>(); const g = new RegExp(CLAIM.source, 'gi'); let m;
  while ((m = g.exec(text))) out.add(m[0].toLowerCase());
  return [...out];
}

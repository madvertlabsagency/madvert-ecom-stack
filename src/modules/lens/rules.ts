/**
 * Madvert Lens rules: pure, deterministic functions. No AI and no guesses about money.
 * A competitor's spend, sales and ROAS are not public, so "likely winner" only means: the advertiser kept paying for it.
 */
export const HOOKS = ['question', 'problem', 'offer', 'urgency', 'how_to', 'social_proof', 'number', 'statement'] as const;
export const OFFERS = ['bundle', 'discount', 'free_gift', 'guarantee', 'free_delivery', 'cash_on_delivery', 'none'] as const;
export const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const ANGLES: [string, RegExp][] = [
  ['focus_and_brain', /\b(focus|brain|memory|mental|clarity|cognitive|nootropic|foggy|concentration|dimagh)\b/gi],
  ['sleep_and_calm', /\b(sleep|calm|relax\w*|stress\w*|anxiety|restful|neend|sukoon|peace)\b/gi],
  ['energy_and_stamina', /\b(energy|stamina|endurance|drained|tired|fatigue|vitality|recharge|taqat|thakan|fuel|power)\b/gi],
  ['gym_and_recovery', /\b(gym|workout\w*|muscle|protein|creatine|recovery|athlete\w*|training|strength)\b/gi],
  ['confidence_and_men', /\b(confident|confidence|mard|men|performance|testosterone|libido)\b/gi],
  ['women', /\b(women|womens|she-?lajit|hormon\w*|pcos|her|glow\w*)\b/gi],
  ['skin_hair_ageing', /\b(skin|hair|nails|collagen|ageing|aging|anti-?aging|nmn|resveratrol)\b/gi],
  ['weight_and_metabolism', /\b(metabolism|metabolic|weight|berberine|cravings|sugar|slim\w*|fat|wazan)\b/gi],
  ['gut_health', /\b(gut|digest\w*|probiotic|bloat\w*|cfu)\b/gi],
  ['liver_and_detox', /\b(liver|detox|cleanse)\b/gi],
  ['purity_and_proof', /\b(pure|purity|lab|tested|certified|asli|authentic|milawat|genuine|gmp|iso|haccp)\b/gi],
  ['easy_to_take', /\b(mess|messy|sticky|bitter|easy|convenient|convenience|on the go|stick|sticks|tasty|taste|gummy|gummies|one capsule|daily capsule)\b/gi],
  ['origin', /\b(himalaya\w*|chitral|gilgit|mountain\w*|altitude|paharon|hunza)\b/gi],
];
export const ANGLE_KEYS = [...ANGLES.map(([k]) => k), 'price_and_offer', 'other'];

export function tagAd(a: { text?: string | null; headline?: string | null; landingUrl?: string | null }) {
  const text = (a.text ?? '').trim(), all = `${a.headline ?? ''} ${text}`;
  const first = text.slice(0, 110), firstLine = text.split(/\n/)[0] ?? '';
  const offer: (typeof OFFERS)[number] = /\bbundle|combo|pack of|buy \d/i.test(all) ? 'bundle'
    : /\d+\s?% ?off|\bsale\b|flat \d+|discount|\bcode\b|instead of/i.test(all) ? 'discount'
    : /free (gift|gold|spoon|spatula)|gifts? free/i.test(all) ? 'free_gift'
    : /money.?back|guarantee/i.test(all) ? 'guarantee'
    : /free (delivery|shipping)|delivery free/i.test(all) ? 'free_delivery'
    : /cash on delivery|\bcod\b/i.test(all) ? 'cash_on_delivery' : 'none';
  const hook: (typeof HOOKS)[number] = /\d+\s?% ?off|\bsale\b|flat \d+|pay ?day/i.test(first) ? 'offer'
    : /\b(last chance|limited|almost (out|gone)|hurry|ends (today|soon)|don.t miss)\b/i.test(first) ? 'urgency'
    : /\b(feeling|tired|drained|stressed|struggl\w*|foggy|running on empty|ditch|say goodbye|messy|thak\w*)\b/i.test(first) ? 'problem'
    : /[?؟]/.test(first) ? 'question'
    : /\b(how to|here.s how|steps?|kaise|tareeqa)\b/i.test(first) ? 'how_to'
    : /\b(reviews?|customers?|loved by|trusted by|people are|rated)\b/i.test(first) ? 'social_proof'
    : /\d/.test(firstLine.slice(0, 60)) ? 'number' : 'statement';
  let angle = 'other', best = 0;
  for (const [k, re] of ANGLES) { const n = all.match(re)?.length ?? 0; if (n > best) { best = n; angle = k; } }
  if (!best && offer !== 'none') angle = 'price_and_offer';
  const language = /[\u0600-\u06FF]/.test(all) ? 'urdu' : /\b(hai|hain|ke|ki|ka|aur|karein|nahi|apni|aap|kya|mein)\b/i.test(all) && (all.match(/\b(hai|hain|ke|ki|ka|aur|karein|nahi|apni|aap|kya|mein)\b/gi)?.length ?? 0) >= 2 ? 'roman_urdu' : 'english';
  return { hook, angle, offer, language, product: productOf(a.landingUrl) };
}

/** First n characters without cutting an emoji in half (half an emoji is not valid text for the database). */
export const cut = (s: string, n: number) => [...s].filter((c) => !/^[\uD800-\uDFFF]$/.test(c)).slice(0, n).join('');

/** The product or collection page an ad sends people to, as a readable name. */
export function productOf(url: string | null | undefined): string | null {
  const m = /\/(products|collections)\/([a-z0-9-]+)(?:\/?$|[?#])/i.exec(url ?? '') ?? /\/products\/([a-z0-9-]+)/i.exec(url ?? '');
  const slug = m?.[2] ?? m?.[1];
  return slug ? nice(slug.replace(/-+/g, '_').toLowerCase()).slice(0, 80) : null;
}
/** Ads with the same opening message are one concept, whatever the picture or emoji. */
export function conceptKey(text: string | null | undefined, headline: string | null | undefined): string {
  const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return cut(n(text ?? ''), 90) || cut(n(headline ?? ''), 90) || 'no text';
}

const DAY = 86_400_000;

/** How much the viewer already knows, suggested from the words of the ad. A person can disagree. */
export const AWARENESS = { unaware: 'Unaware', problem_aware: 'Problem aware', solution_aware: 'Solution aware', product_aware: 'Product aware', most_aware: 'Ready to buy' } as const;
export type Awareness = keyof typeof AWARENESS;
export function awarenessOf(a: { text?: string | null; headline?: string | null; hook: string; angle: string; offer: string }): Awareness {
  const all = `${a.headline ?? ''} ${a.text ?? ''}`;
  if (a.hook === 'offer' || a.hook === 'urgency') return 'most_aware';
  if (a.hook === 'problem' || /\b(tired|stress\w*|struggl\w*|problem|pain|drained|fatigue|weak\w*|bloat\w*|hair ?fall|acne|dull|dard|thakan|pareshan\w*|kamzori|masla)\b/i.test(all)) return 'problem_aware';
  if (a.hook === 'social_proof' || ['purity_and_proof', 'origin'].includes(a.angle) || /\b(vs\.?|versus|compare\w*|review\w*|original|authentic|asli)\b/i.test(all)) return 'product_aware';
  if (/\b(did you know|secret|myth|truth|science behind|kya aap jante|most people)\b/i.test(all)) return 'unaware';
  return 'solution_aware';
}

export const LENGTHS = [['0-10', 'Up to 10 seconds', 0, 10], ['10-20', '10 to 20 seconds', 10, 20], ['20-30', '20 to 30 seconds', 20, 30], ['30-60', '30 to 60 seconds', 30, 60], ['60-120', '1 to 2 minutes', 60, 120], ['120-300', '2 to 5 minutes', 120, 300], ['300-', 'Over 5 minutes', 300, Infinity]] as const;
export const lengthKey = (s: number | null | undefined) => (s === null || s === undefined ? null : LENGTHS.find(([, , a, b]) => s >= a && s < b)?.[0] ?? null);
export const lengthLabel = (k: string) => LENGTHS.find(([x]) => x === k)?.[1] ?? 'Length not known';
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The look of an ad from facts we hold: format, length, and whether a creator ran it with the brand. */
export const STYLES = { creator_video: 'Creator video', short_video: 'Short video, under 20 s', mid_video: 'Video, 20 to 60 s', long_video: 'Long video, over 1 min', video: 'Video', image: 'Single image', carousel: 'Carousel', other: 'Other' } as const;
export function styleOf(a: { format: string; duration_s: number | null; creator: string | null }): keyof typeof STYLES {
  if (a.format !== 'video') return a.format === 'image' || a.format === 'carousel' ? a.format : 'other';
  if (a.creator) return 'creator_video';
  return a.duration_s === null ? 'video' : a.duration_s < 20 ? 'short_video' : a.duration_s <= 60 ? 'mid_video' : 'long_video';
}

export const daysRun = (a: { launched_on: string; paused_on: string | null; last_seen_on: string }) =>
  Math.max(1, Math.round((Date.parse(a.paused_on ?? a.last_seen_on) - Date.parse(a.launched_on)) / DAY) + 1);

export type Tier = 'winner' | 'promising' | 'testing' | 'stopped_early' | 'ended';
export const TIER_LABEL: Record<Tier, string> = { winner: 'Likely winner', promising: 'Promising', testing: 'Being tested', stopped_early: 'Stopped early', ended: 'Ended' };
export interface SignalInput { status: string; days: number; rank: number | null; activeCount: number; conceptAds: number }
/** 0-100 from public facts only: how long it ran (60), still running (15), impression rank (15), same message relaunched (10). */
export function adSignal(a: SignalInput, winnerDays: number): { score: number; tier: Tier; reasons: string[] } {
  const active = a.status === 'active', reasons = [`Ran ${a.days} day${a.days === 1 ? '' : 's'}`];
  let score = Math.min(a.days / winnerDays, 1) * 60;
  if (active) { score += 15; reasons.push('Running when last seen'); }
  const top = active && a.rank !== null && a.activeCount > 3 && a.rank <= Math.ceil(a.activeCount / 4);
  if (active && a.rank !== null && a.activeCount > 0) score += Math.max(0, 1 - (a.rank - 1) / a.activeCount) * 15;
  if (top) reasons.push(`Number ${a.rank} by impressions among their running ads`);
  if (a.conceptAds > 1) { score += Math.min(a.conceptAds - 1, 5) * 2; reasons.push(`Same message used in ${a.conceptAds} ads`); }
  const half = Math.ceil(winnerDays / 2);
  const tier: Tier = a.days >= winnerDays ? 'winner' : a.days >= half || (top && a.days >= 7) ? 'promising' : active ? 'testing' : a.days <= 7 ? 'stopped_early' : 'ended';
  return { score: Math.round(score), tier, reasons };
}

export const median = (v: number[]) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

/** Launches per month and how many lasted. Ads too young to have reached the mark are counted apart, not as failures. */
export function cohorts(ads: { launched_on: string; status: string; days: number }[], winnerDays: number, today: string) {
  const m = new Map<string, { month: string; launched: number; running: number; lasted: number; tooYoung: number }>();
  for (const a of ads) {
    const k = a.launched_on.slice(0, 7), c = m.get(k) ?? { month: k, launched: 0, running: 0, lasted: 0, tooYoung: 0 };
    c.launched++; if (a.status === 'active') c.running++;
    if (a.days >= winnerDays) c.lasted++;
    else if (a.status === 'active' && (Date.parse(today) - Date.parse(a.launched_on)) / DAY < winnerDays) c.tooYoung++;
    m.set(k, c);
  }
  return [...m.values()].sort((a, b) => b.month.localeCompare(a.month));
}

// --- Our own ads ------------------------------------------------------------------------------------------------
export interface Totals { spend: number; impressions: number; clicks: number; lpv: number; atc: number; ic: number; purchases: number; value: number; plays: number; v3: number | null; thru: number | null; p25: number; p50: number; p75: number; p100: number; all: number }
export const emptyTotals = (): Totals => ({ spend: 0, impressions: 0, clicks: 0, lpv: 0, atc: 0, ic: 0, purchases: 0, value: 0, plays: 0, v3: null, thru: null, p25: 0, p50: 0, p75: 0, p100: 0, all: 0 });
export function addTotals(a: Totals, b: Totals): Totals {
  const o = { ...a };
  for (const k of Object.keys(a) as (keyof Totals)[]) o[k] = (a[k] === null && b[k] === null ? null : (a[k] ?? 0) + (b[k] ?? 0)) as never;
  return o;
}
const div = (a: number | null, b: number | null) => (a === null || !b ? null : a / b);
export function ratios(t: Totals) {
  return { ctr: div(t.clicks, t.impressions), cpc: div(t.spend, t.clicks), cpm: t.impressions ? (t.spend * 1000) / t.impressions : null,
    hook: div(t.v3, t.impressions), hold: div(t.thru, t.v3), cvr: div(t.purchases, t.clicks), lpv: div(t.lpv, t.clicks), more: t.all ? div(Math.max(t.all - t.clicks, 0), t.impressions) : null, aov: div(t.value, t.purchases), done: div(t.p100, t.plays), cpa: div(t.spend, t.purchases), roas: t.spend ? t.value / t.spend : null };
}
export type Ratios = ReturnType<typeof ratios>;

/** Share of comparable ads this one beats or equals (0-100). Needs at least 4 comparable ads, otherwise no score. */
export function percentile(v: number | null, all: (number | null)[]): number | null {
  const xs = all.filter((x): x is number => x !== null);
  if (v === null || xs.length < 4) return null;
  const below = xs.filter((x) => x < v).length, equal = xs.filter((x) => x === v).length;
  return Math.round(((below + (equal - 1) / 2) / (xs.length - 1)) * 100);
}

export type LaunchState = 'testing' | 'winner' | 'missed' | 'spent_no_target';
export const LAUNCH_LABEL: Record<LaunchState, string> = { testing: 'Still testing', winner: 'Winner', missed: 'Missed target', spent_no_target: 'Enough spend, no target set' };
export function launchState(t: Totals, s: { minSpend: number; targetCpa: number | null; targetRoas: number | null }): LaunchState {
  if (t.spend < s.minSpend) return 'testing';
  if (s.targetCpa === null && s.targetRoas === null) return 'spent_no_target';
  const r = ratios(t);
  const ok = (s.targetCpa === null || (r.cpa !== null && r.cpa <= s.targetCpa)) && (s.targetRoas === null || (r.roas !== null && r.roas >= s.targetRoas));
  return ok ? 'winner' : 'missed';
}
/** Part n (from 1) of an ad name written as "Concept | Hook | Format" or "Concept_Hook_Format". */
export function namePart(name: string, n: number): string | null {
  const parts = (name.includes('|') ? name.split('|') : name.split('_')).map((x) => x.trim()).filter(Boolean);
  return parts.length > 1 ? parts[n - 1] ?? null : null;
}

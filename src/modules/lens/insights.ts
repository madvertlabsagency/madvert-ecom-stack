/** What to scale, what to cut, what to fix and what to make next. Plain rules over our own results; every line says why. */
import { addDaysIso } from '@/modules/growth/metrics';
import type { CompAd, OwnAd, OwnGroup } from './queries';
import { median, nice, ratios, STYLES, type Totals } from './rules';

export interface Targets { minSpend: number; targetCpa: number | null; targetRoas: number | null }
export interface Advice { g: OwnGroup; why: string; todo: string }
export interface Bench { cpa: number | null; roas: number | null; fromTarget: boolean }
/** The target when one is set, otherwise the account's own average. */
export function bench(total: Totals, t: Targets): Bench {
  const r = ratios(total);
  return { cpa: t.targetCpa ?? r.cpa, roas: t.targetRoas ?? r.roas, fromTarget: t.targetCpa !== null || t.targetRoas !== null };
}
export function advise(groups: OwnGroup[], total: Totals, t: Targets, money: (v: number) => string) {
  const b = bench(total, t), word = b.fromTarget ? 'target' : 'account average', avg = total.spend / Math.max(groups.length, 1), enough = groups.filter((g) => g.totals.spend >= t.minSpend && g.totals.spend > 0);
  const scale: Advice[] = [], cut: Advice[] = [], fix: Advice[] = [];
  for (const g of enough) {
    const r = g.r, n = g.totals.purchases, cpaOk = b.cpa === null || (r.cpa !== null && r.cpa <= b.cpa * (b.fromTarget ? 1 : 0.85)), roasOk = b.roas === null || (r.roas !== null && r.roas >= b.roas * (b.fromTarget ? 1 : 1.15));
    if (n >= 3 && cpaOk && roasOk && (b.cpa !== null || b.roas !== null)) { scale.push({ g, why: `${n} purchases at ${money(r.cpa!)} each, better than the ${word}${b.cpa !== null ? ` of ${money(b.cpa)}` : ''}.`, todo: g.totals.spend < avg ? 'It had less money than your average creative. Raise its budget in small steps and watch cost per purchase.' : 'It already gets budget. Make two or three new openings of the same idea before it gets tired.' }); continue; }
    if (b.cpa !== null && ((n === 0 && g.totals.spend >= b.cpa * 2) || (r.cpa !== null && r.cpa >= b.cpa * 2))) { cut.push({ g, why: n ? `Each purchase cost ${money(r.cpa!)}, more than double the ${word} of ${money(b.cpa)}.` : `It spent ${money(g.totals.spend)} without a purchase. That is more than two purchases should cost.`, todo: 'Stop it in Ads Manager, after you check that tracking was working in these dates.' }); continue; }
    const s = g.scores;
    if (s.click !== null && s.convert !== null && s.click >= 65 && s.convert <= 35) fix.push({ g, why: 'People click it more than your other ads, but few of them buy.', todo: 'Check that the page shows the same promise, price and delivery terms as the ad.' });
    else if (s.hook !== null && s.hook <= 30 && ((s.convert ?? 0) >= 60 || (s.hold ?? 0) >= 60)) fix.push({ g, why: 'Few people stop for it, yet those who stay do well.', todo: 'Keep the body and film three new first seconds.' });
    else if (s.hook !== null && s.hold !== null && s.hook >= 65 && s.hold <= 30) fix.push({ g, why: 'People stop, then leave within seconds.', todo: 'The next scene has to answer the opening. Cut the intro and move the product demonstration forward.' });
  }
  return { bench: b, judged: enough.length, scale: scale.sort((x, y) => (x.g.r.cpa ?? 0) - (y.g.r.cpa ?? 0)), cut: cut.sort((x, y) => y.g.totals.spend - x.g.totals.spend), fix };
}

export interface Idea { title: string; why: string; angle: string; awareness: string; format: string; example: CompAd | null }
/** New ads worth making: more of what sells for us, and messages rivals keep paying for that we never tried. */
export function ideas(groups: OwnGroup[], own: OwnAd[], ads: CompAd[], t: Targets, today: string): Idea[] {
  const out: Idea[] = [], best = groups.filter((g) => g.totals.purchases >= 3 && g.totals.spend >= t.minSpend && g.lead.angle !== 'not known' && g.lead.angle !== 'other').sort((a, b) => (a.r.cpa ?? 1e12) - (b.r.cpa ?? 1e12))[0];
  const fmt = (a: CompAd) => (a.format === 'video' ? 'ugc_video' : a.format === 'carousel' ? 'carousel' : 'static');
  if (best) {
    const has = new Set(own.filter((a) => a.angle === best.lead.angle).map((a) => a.format)), other = has.has('video') ? (has.has('image') ? 'carousel' : 'static') : 'ugc_video';
    out.push({ title: `${nice(best.lead.angle)} again, as ${other === 'ugc_video' ? 'a creator video' : other === 'static' ? 'a single image' : 'a carousel'}`, why: `"${best.label}" has your lowest cost per purchase. You have not shown the same message in this format.`, angle: best.lead.angle, awareness: 'problem_aware', format: other, example: null });
  }
  const mine = new Set(own.map((a) => a.angle)), recent = ads.filter((a) => a.kind === 'competitor' && a.angle !== 'other' && (a.status === 'active' || a.launched_on >= addDaysIso(today, -120)));
  const gaps = [...new Set(recent.map((a) => a.angle))].filter((x) => !mine.has(x)).map((angle) => { const v = recent.filter((a) => a.angle === angle).sort((x, y) => y.score - x.score); return { angle, v, brands: new Set(v.map((a) => a.competitor_id)).size, life: median(v.map((a) => a.days))! }; }).filter((x) => x.v.length >= 2).sort((a, b) => b.brands * b.life - a.brands * a.life);
  for (const x of gaps.slice(0, 4)) out.push({ title: `Try the message "${nice(x.angle)}"`, why: `${x.brands} brand${x.brands === 1 ? '' : 's'} ran ${x.v.length} ads on it lately, with a median life of ${x.life} days. You have none.`, angle: x.angle, awareness: x.v[0]!.awareness, format: fmt(x.v[0]!), example: x.v[0]! });
  const lasting = recent.filter((a) => a.tier === 'winner'), style = [...new Set(lasting.map((a) => a.style))].map((s) => ({ s, n: lasting.filter((a) => a.style === s).length })).sort((a, b) => b.n - a.n)[0];
  if (style && style.n >= 3) { const e = lasting.filter((a) => a.style === style.s).sort((a, b) => b.score - a.score)[0]!; out.push({ title: `A ${STYLES[style.s as keyof typeof STYLES].toLowerCase()} on ${nice(e.angle).toLowerCase()}`, why: `${style.n} of the ${lasting.length} long-running competitor ads have this look.`, angle: e.angle, awareness: e.awareness, format: fmt(e), example: e }); }
  return out.slice(0, 6);
}

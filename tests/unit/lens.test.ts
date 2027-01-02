import { ANGLE_OPTIONS, draftAd, FORMATS, overlap } from '@/modules/lens/playbook';
import { advise } from '@/modules/lens/insights';
import { PRESETS } from '@/modules/lens/reports';
import { claimFlags } from '@/modules/research/text';
import { containsPii } from '@/modules/growth/metrics';
import { describe, expect, it } from 'vitest';
import { adSignal, cohorts, conceptKey, cut, daysRun, emptyTotals, launchState, lengthKey, namePart, percentile, productOf, ratios, tagAd } from '@/modules/lens/rules';
import { flat, link, pickMetrics } from '@/modules/lens/metrics';
import { toCreative } from '@/modules/lens/meta-creatives';

describe('Lens rules', () => {
  it('counts both the first and the last day', () => {
    expect(daysRun({ launched_on: '2026-12-01', paused_on: '2026-12-01', last_seen_on: '2026-12-01' })).toBe(1);
    expect(daysRun({ launched_on: '2026-12-01', paused_on: null, last_seen_on: '2026-12-30' })).toBe(30);
  });
  it('calls an ad a likely winner only when it ran long enough', () => {
    const s = (o: object) => adSignal({ status: 'inactive', days: 5, rank: null, activeCount: 10, conceptAds: 1, ...o }, 30);
    expect(s({ days: 30 })).toMatchObject({ tier: 'winner', score: 60 });
    expect(s({ days: 29 }).tier).toBe('promising');
    expect(s({}).tier).toBe('stopped_early');
    expect(s({ status: 'active' }).tier).toBe('testing');
    expect(s({ status: 'active', days: 60, rank: 1, conceptAds: 9 }).score).toBe(100);
  });
  it('does not count ads that are too young as failures', () => {
    expect(cohorts([{ launched_on: '2026-12-25', status: 'active', days: 7 }, { launched_on: '2026-12-02', status: 'inactive', days: 3 }], 30, '2026-12-31')).toEqual([{ month: '2026-12', launched: 2, running: 1, lasted: 0, tooYoung: 1 }]);
  });
  it('reads hook, offer, product and concept from public text', () => {
    expect(tagAd({ text: 'Feeling tired all day? Free delivery.', headline: 'More energy', landingUrl: 'https://x.pk/products/lions-mane?v=1' })).toMatchObject({ hook: 'problem', offer: 'free_delivery', angle: 'energy_and_stamina', product: 'Lions mane', language: 'english' });
    expect(productOf(null)).toBeNull();
    expect(conceptKey('🔥 Feeling  TIRED?', null)).toBe(conceptKey('feeling tired', null));
  });
  it('never cuts an emoji in half', () => { expect(cut('a🔥b', 2)).toBe('a🔥'); expect(cut('ab\uD83D', 5)).toBe('ab'); });
  it('never shows a rate without its base', () => {
    expect(ratios(emptyTotals())).toMatchObject({ ctr: null, hook: null, cpa: null, roas: null });
    expect(percentile(1, [1, 2, 3])).toBeNull();
    expect(percentile(4, [1, 2, 3, 4])).toBe(100);
  });
  it('judges a launch only with enough spend and a target', () => {
    const t = { ...emptyTotals(), spend: 600000, purchases: 4 };
    expect(launchState(t, { minSpend: 700000, targetCpa: 150000, targetRoas: null })).toBe('testing');
    expect(launchState(t, { minSpend: 500000, targetCpa: null, targetRoas: null })).toBe('spent_no_target');
    expect(launchState(t, { minSpend: 500000, targetCpa: 150000, targetRoas: null })).toBe('winner');
    expect(launchState({ ...t, purchases: 0 }, { minSpend: 500000, targetCpa: 150000, targetRoas: null })).toBe('missed');
  });
  it('builds report links and name parts', () => {
    expect(link('/lens/creatives', { p: '7', ok: 'Saved' }, { g: 'hook', p: undefined })).toBe('/lens/creatives?g=hook');
    expect(pickMetrics(flat({ m: ['ctr', 'nope', 'cpa'] }).m)).toEqual(['ctr', 'cpa']);
    expect(namePart('Energy | Question | Video', 2)).toBe('Question');
    expect(namePart('Plain name', 1)).toBeNull();
  });
  it('maps a Meta ad without inventing missing fields', () => {
    expect(toCreative({ id: '1', creative: { id: '9', object_type: 'VIDEO', object_story_spec: { video_data: { message: 'Hi', call_to_action: { value: { link: 'https://a.pk' } } } } } })).toMatchObject({ format: 'video', body: 'Hi', landingUrl: 'https://a.pk', headline: undefined });
    expect(toCreative({ id: '1' })).toMatchObject({ format: 'other', body: undefined });
  });
  it('writes an original draft for every message, format and language without claims or people’s details', () => {
    for (const angle of ANGLE_OPTIONS) for (const format of Object.keys(FORMATS)) for (const lang of ['roman_ur', 'en'] as const) for (const awareness of ['problem_aware', 'most_aware', 'product_aware'] as const) {
      const d = draftAd({ product: 'Honey sticks', angle, awareness, format, lang, seconds: 30, offer: '', cta: '' }), all = JSON.stringify(d);
      expect(claimFlags(all.replace(/"why":.*/, ''))).toEqual([]); expect(containsPii(all)).toBe(false); expect(d.hooks).toHaveLength(5);
      if (d.scenes.length) { expect(d.scenes[0]).toMatchObject({ from: 0, to: 3 }); expect(d.scenes.at(-1)!.to).toBe(30); d.scenes.forEach((s, i) => { expect(s.to).toBeGreaterThan(s.from); if (i) expect(s.from).toBe(d.scenes[i - 1]!.to); }); expect(new Set(d.scenes.map((s) => s.voice)).size).toBe(d.scenes.length); }
    }
  });
  it('notices a script that repeats the reference', () => {
    const ref = 'feeling tired every single day at work and nothing seems to help you';
    expect(overlap(ref, ref)).toBe(1); expect(overlap('shaam ko gaari mein baithe hain aur dil nahi karta', ref)).toBe(0);
  });
  it('separates what to scale from what to stop', () => {
    const g = (key: string, t: object) => { const totals = { ...emptyTotals(), ...t }; return { key, label: key, ads: [], lead: { angle: 'women' }, totals, r: ratios(totals), prev: null, scores: { hook: null, hold: null, click: null, convert: null } } as never; };
    const list = [g('good', { spend: 300000, purchases: 5 }), g('bad', { spend: 400000, purchases: 0 }), g('new', { spend: 100, purchases: 0 })], t = { minSpend: 100000, targetCpa: 100000, targetRoas: null };
    const a = advise(list, { ...emptyTotals(), spend: 700100, purchases: 5 }, t, String);
    expect(a.scale.map((x) => x.g.key)).toEqual(['good']); expect(a.cut.map((x) => x.g.key)).toEqual(['bad']); expect(a.judged).toBe(2);
  });
  it('sorts videos by length and keeps every report well formed', () => {
    expect([null, 5, 10, 59, 400].map((x) => lengthKey(x))).toEqual([null, '0-10', '10-20', '30-60', '300-']);
    for (const p of Object.values(PRESETS)) expect(p.href ?? p.m.length).toBeTruthy();
  });
});

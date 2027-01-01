import { describe, expect, it } from 'vitest';
import { adSignal, cohorts, conceptKey, cut, daysRun, emptyTotals, launchState, namePart, percentile, productOf, ratios, tagAd } from '@/modules/lens/rules';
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
});

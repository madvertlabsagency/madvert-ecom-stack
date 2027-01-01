import { beforeAll, describe, expect, it } from 'vitest';
import { asSystem, asUser, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { initializeGrowth } from '@/modules/growth/demo';
import { growthAction } from '@/modules/growth/access';
import { brandForKey, IngestSchema, ingestCompetitor, ingestOwn } from '@/modules/lens/ingest';
import { competitorAds, competitors, groupOwn, ownAds } from '@/modules/lens/queries';
import { ownReport } from '@/modules/lens/own-report';
import * as op from '@/modules/lens/operations';

let A: { brandId: string; userId: string }, B: typeof A;
const c = () => ({ ...A, today: '2026-12-31' });
const ad = (id: string, o: object = {}) => ({ id, format: 'image', status: 'active', launchedOn: '2026-12-01', rank: 1, headline: 'Calm days', text: 'Stressed all day? '.repeat(40), landingUrl: 'https://rival.pk/products/calm', mediaUrl: 'https://cdn.pk/a.jpg', ...o });
const comp = (ads: object[], o: object = {}) => { const d = IngestSchema.parse({ kind: 'competitor', source: 'test', asOf: '2026-12-31', competitor: { pageId: '1234567', name: 'Rival', domain: 'rival.pk' }, ads, ...o }); if (d.kind !== 'competitor') throw new Error(); return d; };
const own = (spend: string) => { const d = IngestSchema.parse({ kind: 'own', source: 'test', account: { id: '5550001', name: 'Mine', currency: 'PKR' }, rows: [{ day: '2026-12-30', campaignId: 'c1', campaignName: 'Camp', adSetId: 's1', adSetName: 'Set', adId: 'a1', adName: 'Energy | Question', spend, impressions: 2000, linkClicks: 40, views3s: 600, thruplays: 150, purchases: 0, purchaseValue: '0' }], creatives: [{ adId: 'a1', format: 'video', headline: 'Energy', body: 'Tired?' }] }); if (d.kind !== 'own') throw new Error(); return d; };

beforeAll(async () => {
  A = await makeTenant('Lens A'); B = await makeTenant('Lens B');
  for (const t of [A, B]) await asSystem(async (tx) => { await initializeBrandFinance(tx, t.brandId, 'PKR'); await initializeGrowth(tx, t.brandId, 'PKR' as never); });
}, 60000);

describe('Madvert Lens', () => {
  it('completes a requested brand and keeps one row per ad however often it is sent', async () => {
    await asSystem((tx) => op.requestCompetitor(tx, c(), { name: 'Rival Store', domain: 'https://www.rival.pk/shop' }));
    for (let i = 0; i < 2; i++) await asSystem((tx) => ingestCompetitor(tx, A.brandId, comp([ad('10001'), ad('10002', { rank: 2 })], { activeIds: ['10001', '10002'] })));
    await asSystem(async (tx) => {
      expect(await competitors(tx, A.brandId)).toMatchObject([{ status: 'tracking', page_id: '1234567', ads: 2 }]);
      const ads = await competitorAds(tx, A.brandId, 30);
      expect(ads).toHaveLength(2);
      expect(ads[0]).toMatchObject({ days: 31, tier: 'winner', conceptAds: 2, launched_on: '2026-12-01' });
      expect(ads[0]!.excerpt!.length).toBeLessThanOrEqual(160);
    });
  });
  it('marks missing ads as stopped, but an empty list stops nothing', async () => {
    await asSystem(async (tx) => {
      expect((await ingestCompetitor(tx, A.brandId, comp([], { activeIds: [] }))).stopped).toBe(0);
      expect((await ingestCompetitor(tx, A.brandId, comp([], { activeIds: ['10001'] }))).stopped).toBe(1);
      const [x] = await tx`select status, paused_on::text, rank from lens.competitor_ads where external_id = '10002' and brand_id = ${A.brandId}`;
      expect(x).toMatchObject({ status: 'inactive', paused_on: '2026-12-31', rank: null });
    });
  });
  it('counts days only up to the day the source last saw the ad', async () => {
    await asSystem(async (tx) => {
      await ingestCompetitor(tx, A.brandId, comp([ad('20001', { launchedOn: '2026-12-20', seenOn: '2026-12-23' })], { asOf: '2026-12-24', competitor: { pageId: '7654321', name: 'Lagging' } }));
      const [x] = (await competitorAds(tx, A.brandId, 30)).filter((a) => a.external_id === '20001');
      expect(x).toMatchObject({ days: 4, last_seen_on: '2026-12-23', through: '2026-12-24' });
      await tx`delete from lens.competitors where id = ${x!.competitor_id}`;
    });
  });
  it('rejects unsafe links and bad ids', () => {
    expect(comp([ad('10003', { mediaUrl: 'javascript:alert(1)' })]).ads[0]!.mediaUrl).toBeNull();
    expect(() => comp([ad('x')])).toThrow();
  });
  it('accepts a key only for its own brand and only until it is revoked', async () => {
    const key = await asSystem((tx) => op.createKey(tx, c(), 'Collector'));
    expect(await asSystem((tx) => brandForKey(tx, key))).toBe(A.brandId);
    expect(await asSystem((tx) => brandForKey(tx, `${key.slice(0, -1)}_`))).toBeNull();
    const [k] = await asSystem((tx) => tx`select id, key_hash from lens.ingest_keys where brand_id = ${A.brandId}`);
    expect(k!.key_hash).not.toContain(key);
    await expect(asUser(A.userId, (tx) => tx`select * from lens.ingest_keys`)).rejects.toThrow(/permission denied/);
    await asSystem((tx) => op.revokeKey(tx, c(), k!.id));
    expect(await asSystem((tx) => brandForKey(tx, key))).toBeNull();
  });
  it('hides one brand from another and allows no direct writes', async () => {
    expect(await asUser(A.userId, (tx) => tx`select id from lens.competitor_ads`)).toHaveLength(2);
    expect(await asUser(B.userId, (tx) => tx`select id from lens.competitor_ads`)).toHaveLength(0);
    await expect(asUser(A.userId, (tx) => tx`update lens.competitor_ads set headline = 'x'`)).rejects.toThrow(/permission denied/);
    await expect(growthAction(B.userId, A.brandId, 'operate', (tx) => op.createBoard(tx, c(), { name: 'x' }))).rejects.toThrow(/permission/);
  });
  it('stores own results once, never over rows from the Meta API, and reports them', async () => {
    await asSystem(async (tx) => {
      await ingestOwn(tx, A.brandId, own('1500.50')); await ingestOwn(tx, A.brandId, own('1600.00'));
      const ads = await ownAds(tx, A.brandId, '2026-12-01', '2026-12-31');
      expect(ads).toHaveLength(1);
      expect(ads[0]).toMatchObject({ format: 'video', hook: 'problem', totals: { spend: 160000, v3: 600 } });
      expect(groupOwn(ads, 'creative', 1000)[0]!.r).toMatchObject({ hook: 0.3, hold: 0.25, ctr: 0.02, cpa: null });
      expect((await ownReport(tx, A.brandId, { g: 'part2' }, { from: '2026-12-01', to: '2026-12-31' }, 1000)).groups[0]!.key).toBe('Question');
      await tx`update growth.insights_daily set source = 'api', spend_brand_minor = 777 where brand_id = ${A.brandId}`;
      await ingestOwn(tx, A.brandId, own('9999.00'));
      expect((await ownAds(tx, A.brandId, '2026-12-01', '2026-12-31'))[0]!.totals.spend).toBe(777);
    });
  });
  it('saves boards, labels and reports, and briefs the pattern without their words', async () => {
    await asSystem(async (tx) => {
      const [x] = await tx`select id from lens.competitor_ads where external_id = '10001' and brand_id = ${A.brandId}`, id = x!.id as string;
      const board = await op.saveToBoard(tx, c(), { adId: id, newBoard: 'Ideas', note: 'Clear opening' });
      await op.saveToBoard(tx, c(), { adId: id, boardId: board });
      expect(await tx`select note from lens.board_items where board_id = ${board}`).toMatchObject([{ note: 'Clear opening' }]);
      await op.setLabels(tx, c(), id, 'UGC, ugc , Studio');
      await ingestCompetitor(tx, A.brandId, comp([ad('10001')]));
      expect((await tx`select labels from lens.competitor_ads where id = ${id}`)[0]!.labels).toEqual(['ugc', 'studio']);
      await expect(op.saveView(tx, c(), { name: 'Bad', path: 'https://evil.example' })).rejects.toThrow();
      await op.briefFromAd(tx, c(), id);
      const [b] = await tx`select row_to_json(b)::text as j from growth.briefs b where brand_id = ${A.brandId}`;
      expect(b!.j).toContain('ORIGINAL'); expect(b!.j).not.toContain('Stressed all day'); expect(b!.j).not.toContain('Calm days');
    });
  });
});

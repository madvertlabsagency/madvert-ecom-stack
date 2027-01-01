import { beforeAll, describe, expect, it } from 'vitest';
import { asSystem, asUser, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { initializeGrowth } from '@/modules/growth/demo';
import { growthAction } from '@/modules/growth/access';
import { brandForKey, IngestSchema, ingestCompetitor, ingestOwn, ingestPublic, ingestTranscripts, PublicSchema } from '@/modules/lens/ingest';
import { competitorAds, competitors, groupOwn, ownAds } from '@/modules/lens/queries';
import { ownReport } from '@/modules/lens/own-report';
import * as op from '@/modules/lens/operations';
import * as brief from '@/modules/lens/briefs';
import * as team from '@/modules/lens/team';
import { lensAction } from '@/modules/lens/access';
import { creators } from '@/modules/lens/creators';
import { COMPLIANCE_ITEMS } from '@/modules/growth/operations';

let A: { brandId: string; userId: string }, B: typeof A;
const c = () => ({ ...A, today: '2026-12-31' });
const ad = (id: string, o: object = {}) => ({ id, format: 'image', status: 'active', launchedOn: '2026-12-01', rank: 1, headline: 'Calm days', text: 'Stressed all day? Your evenings deserve a calmer finish after work. '.repeat(10), landingUrl: 'https://rival.pk/products/calm', mediaUrl: 'https://cdn.pk/a.jpg', ...o });
const comp = (ads: object[], o: object = {}) => { const d = IngestSchema.parse({ kind: 'competitor', source: 'test', asOf: '2026-12-31', competitor: { pageId: '1234567', name: 'Rival', domain: 'rival.pk' }, ads, ...o }); if (d.kind !== 'competitor') throw new Error(); return d; };
const own = (spend: string) => { const d = IngestSchema.parse({ kind: 'own', source: 'test', account: { id: '5550001', name: 'Mine', currency: 'PKR' }, rows: [{ day: '2026-12-30', campaignId: 'c1', campaignName: 'Camp', adSetId: 's1', adSetName: 'Set', adId: 'a1', adName: 'Energy | Question', spend, impressions: 2000, linkClicks: 40, views3s: 600, thruplays: 150, purchases: 0, purchaseValue: '0' }], creatives: [{ adId: 'a1', format: 'video', headline: 'Energy', body: 'Tired?' }] }); if (d.kind !== 'own') throw new Error(); return d; };

beforeAll(async () => {
  A = await makeTenant('Lens A'); B = await makeTenant('Lens B');
  for (const t of [A, B]) await asSystem(async (tx) => { await initializeBrandFinance(tx, t.brandId, 'PKR'); await initializeGrowth(tx, t.brandId, 'PKR' as never); });
}, 60000);

describe('Madvert Analytics', () => {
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
      const bid = await brief.draftBrief(tx, c(), { adId: id, product: 'Calm sticks', format: 'ugc_video', lang: 'roman_ur', seconds: 30, offer: '', cta: '', count: 2 });
      const [b] = await tx`select row_to_json(b)::text as j, body from growth.briefs b where id = ${bid}`;
      expect(b!.j).not.toContain('Stressed all day'); expect(b!.j).not.toContain('Calm days'); expect(b!.body.plan).toMatchObject({ inspiration: id, count: 2 });
      expect(await brief.briefChecks(tx, A.brandId, { script: 'Stressed all day? Your evenings deserve a calmer finish after work.', text: '[PRICE] it cures stress', inspiration: id })).toHaveLength(3);
      await expect(brief.startProduction(tx, c(), bid)).rejects.toThrow(/Approve/);
      await expect(brief.decideBrief(tx, c(), bid, 'approve', ['no_guarantees'])).rejects.toThrow(/Missing/);
      await brief.decideBrief(tx, c(), bid, 'approve', COMPLIANCE_ITEMS.map(([k]) => k));
      expect(await brief.startProduction(tx, c(), bid)).toBe(2); expect(await brief.startProduction(tx, c(), bid)).toBe(0);
    });
  });
  it('keeps full text, fills transcripts for every project, and copies followed brands', async () => {
    await asSystem(async (tx) => {
      const [x] = await tx`select id, body from lens.competitor_ads where external_id = '10001' and brand_id = ${A.brandId}`;
      expect(x!.body.length).toBeGreaterThan(160);
      await ingestPublic(tx, A.brandId, PublicSchema.parse({ kind: 'public', source: 'test', checkedOn: '2026-12-31', brands: [{ motionId: 'm1', pageId: '1234567', name: 'Rival' }], creators: [{ handle: 'sara.fit', niches: ['fitness'], followers: 12000, checkedOn: '2026-12-31' }] }));
      const [d] = await tx`select id from lens.directory where motion_id = 'm1'`;
      expect(await op.followBrands(tx, { ...B, today: '2026-12-31' }, [d!.id], 'inspiration')).toBe(1);
      await ingestTranscripts(tx, A.brandId, { kind: 'transcripts', source: 'test', items: [{ id: '10001', segments: [{ s: 0, e: 2, t: 'Salam' }] }] });
      expect(await tx`select 1 from lens.competitor_ads where external_id = '10001' and transcript_state = 'ready'`).toHaveLength(2);
      expect((await competitorAds(tx, B.brandId, 30, undefined, { q: 'salam' })).filter((a) => a.hit)).toHaveLength(1);
      expect((await creators(tx, A.brandId, [])).find((k) => k.key === 'sara.fit')).toMatchObject({ followers: 12000, status: null });
    });
  });
  it('invites a person to one project only, with the rights that were given', async () => {
    const mine = { brandId: A.brandId, userId: A.userId, today: '2026-12-31' };
    await expect(asSystem((tx) => team.createInvite(tx, mine, [A.brandId], { email: 'x@y.pk', level: 'client', seeMoney: false, brandIds: [B.brandId] }))).rejects.toThrow(/manage/);
    const token = await asSystem((tx) => team.createInvite(tx, mine, [A.brandId], { email: 'Client@Lens.pk', level: 'client', seeMoney: false, brandIds: [A.brandId] }));
    await expect(asSystem((tx) => team.acceptInvite(tx, token, { password: 'short' }))).rejects.toThrow();
    await asSystem((tx) => team.acceptInvite(tx, token, { password: 'long enough password' }));
    await expect(asSystem((tx) => team.acceptInvite(tx, token, { password: 'long enough password' }))).rejects.toThrow(/used or too old/);
    const [u] = await asSystem((tx) => tx`select u.id, u.encrypted_password = extensions.crypt('long enough password', u.encrypted_password) as ok from auth.users u where email = 'client@lens.pk'`), id = u!.id as string;
    expect(u!.ok).toBe(true);
    expect(await lensAction(id, A.brandId, 'read', async () => 1)).toBe(1);
    for (const cap of ['operate', 'approve', 'configure', 'finance', 'admin'] as const) await expect(lensAction(id, A.brandId, cap, async () => 1)).rejects.toThrow(/permission/);
    await expect(lensAction(id, B.brandId, 'read', async () => 1)).rejects.toThrow(/permission/);
    await expect(growthAction(id, A.brandId, 'read', async () => 1)).rejects.toThrow(/permission/);
    expect(await asUser(id, (tx) => tx`select id from lens.competitor_ads where brand_id <> ${A.brandId}`)).toHaveLength(0);
    expect(await asUser(id, (tx) => tx`select id from core.brands`)).toHaveLength(0);
    await asSystem((tx) => team.setMember(tx, mine, id, 'manager', true));
    expect(await lensAction(id, A.brandId, 'configure', async () => 1)).toBe(1);
    await expect(lensAction(id, A.brandId, 'admin', async () => 1)).rejects.toThrow(/permission/);
    // An address that already has an account never gets a new password through an invite.
    const again = await asSystem((tx) => team.createInvite(tx, mine, [A.brandId], { email: 'client@lens.pk', level: 'creator', seeMoney: false, brandIds: [A.brandId] }));
    await expect(asSystem((tx) => team.acceptInvite(tx, again, { password: 'another password' }))).rejects.toThrow('SIGN_IN');
    await asSystem((tx) => team.removeMember(tx, mine, id));
    await expect(lensAction(id, A.brandId, 'read', async () => 1)).rejects.toThrow(/permission/);
    const p = await asSystem((tx) => team.createProject(tx, mine, { name: 'Lens A', currency: 'PKR', timezone: 'Asia/Karachi' }));
    expect(await lensAction(A.userId, p, 'admin', async () => 1)).toBe(1);
  });
});

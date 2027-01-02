import { beforeAll, describe, expect, it } from 'vitest';
import { asSystem, asUser, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { initializeGrowth } from '@/modules/growth/demo';
import { growthAction } from '@/modules/growth/access';
import { brandForKey, IngestSchema, ingestCompetitor, ingestOwn, ingestPublic, ingestTranscripts, PublicSchema } from '@/modules/lens/ingest';
import { competitorAds, competitors, groupOwn, ownAds } from '@/modules/lens/queries';
import { ownReport } from '@/modules/lens/own-report';
import { SourceError, type AdSource } from '@/modules/lens/adlib';
import * as refresh from '@/modules/lens/refresh';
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

  it('Get new ads: one run at a time, keeps kept files, and never stops an ad whose twin still runs', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date()), T = await makeTenant('Lens R'), x = { ...T, today };
    const src = (o: Partial<AdSource> = {}): AdSource => ({ name: 'Test', balance: async () => 1, findPage: async (n) => ({ page: n === 'Named' ? { id: '8880002', name: n } : null, credits: 1 }), transcript: async () => ({ text: 'Salam. This is the script.', credits: 1 }),
      brandAds: async (p) => ({ name: p === '8880001' ? 'Main' : 'Named', complete: true, credits: 2, ads: [{ id: `${p}1`, format: 'video', status: 'active', launchedOn: '2026-12-01', seenOn: today, rank: 1, text: 'Same message', mediaUrl: 'https://x.fbcdn.net/new.mp4' }] }), ...o });
    const first = comp([ad('88800011', { format: 'video', text: 'Same message', headline: null }), ad('90001', { text: 'Same message', headline: null }), ad('90002', { text: 'Another message entirely', headline: null })], { asOf: '2026-12-20', competitor: { pageId: '8880001', name: 'Main' } });
    await asSystem((tx) => ingestCompetitor(tx, T.brandId, first));
    await asSystem(async (tx) => { for (const n of ['Named', 'Nobody']) await op.requestCompetitor(tx, x, { name: n, domain: '' }); });
    await expect(asSystem((tx) => refresh.openRefresh(tx, x, null))).rejects.toThrow(/Settings/);
    await asSystem((tx) => refresh.saveSource(tx, x, 'secret-key-1234567890', 100));
    const [sec] = await asSystem((tx) => tx`select ciphertext from core.integration_secrets where brand_id = ${T.brandId} and name = 'api_key'`);
    expect(sec!.ciphertext).not.toContain('secret-key');
    await asSystem(async (tx) => { await tx`update lens.competitor_ads set media_url = 'https://ours/1', media_kept = true where brand_id = ${T.brandId} and external_id = '88800011'`; const [v] = await tx`select id from lens.competitor_ads where brand_id = ${T.brandId} and external_id = '88800011'`; await op.requestTranscript(tx, x, v!.id); });
    const run = await asSystem((tx) => refresh.openRefresh(tx, x, null));
    await expect(asSystem((tx) => refresh.openRefresh(tx, x, null))).rejects.toThrow(/already running/);
    expect(await refresh.stepRefresh(run, { budgetMs: 20_000, source: src(), media: async () => 'done', seconds: async () => 12.5 })).toBe('done');
    await asSystem(async (tx) => {
      expect(await refresh.lastRefresh(tx, T.brandId)).toMatchObject({ status: 'done', total: 3, left: 0, ads: 2, transcripts: 1, credits: 7, notes: [expect.stringContaining('Nobody')] });
      const by = Object.fromEntries((await tx`select external_id, status, paused_on::text, media_url, duration_s::float8, transcript from lens.competitor_ads where brand_id = ${T.brandId}`).map((a) => [a.external_id, a]));
      expect(by['88800011']).toMatchObject({ status: 'active', media_url: 'https://ours/1', duration_s: 12.5, transcript: [{ s: 0, e: 0, t: 'Salam.' }, { s: 0, e: 0, t: 'This is the script.' }] });
      expect(by['90001']).toMatchObject({ status: 'active' });
      expect(by['90002']).toMatchObject({ status: 'inactive', paused_on: '2026-12-20' });
      expect(by['88800021']).toMatchObject({ status: 'active' });
    });
    const again = await asSystem((tx) => refresh.openRefresh(tx, x, null));
    expect(await refresh.stepRefresh(again, { budgetMs: 20_000, source: src({ brandAds: async () => { throw new SourceError('The credits of the ad service are used up.', 'credits'); } }) })).toBe('failed');
    expect(await asSystem((tx) => refresh.lastRefresh(tx, T.brandId))).toMatchObject({ status: 'failed', notes: expect.arrayContaining(['The credits of the ad service are used up.']) });
    await asSystem((tx) => refresh.removeSource(tx, x));
    expect(await asSystem((tx) => tx`select 1 from core.integration_secrets where brand_id = ${T.brandId}`)).toHaveLength(0);
  });

  it('agency view: a client company with its own login sees itself and nothing else', async () => {
    const mine = { brandId: A.brandId, userId: A.userId, today: '2026-12-31' }, add = (o: object = {}) => asSystem((tx) => team.createClient(tx, mine, { name: 'Gracy Look', website: 'gracylook.pk', person: 'Owner', email: 'Owner@Gracy.pk', password: 'first password 1', currency: 'PKR', timezone: 'Asia/Karachi', monthlyCredits: '5', ...o }));
    await expect(add({ password: 'short' })).rejects.toThrow();
    await expect(add({ website: 'not a site' })).rejects.toThrow();
    expect(await asSystem((tx) => tx`select 1 from core.brands where name = 'Gracy Look'`)).toHaveLength(0);
    const g = await add(), other = await add({ name: 'Other Client', email: 'boss@other.pk' });
    const uid = async (e: string) => (await asSystem((tx) => tx`select id from auth.users where email = ${e}`))[0]!.id as string, id = await uid('owner@gracy.pk'), boss = await uid('boss@other.pk');
    for (const cap of ['read', 'operate', 'approve', 'configure', 'finance', 'people'] as const) { expect(await lensAction(id, g.id, cap, async () => 1)).toBe(1); for (const b of [A.brandId, other.id]) await expect(lensAction(id, b, cap, async () => 1)).rejects.toThrow(/permission/); }
    await expect(lensAction(id, g.id, 'admin', async () => 1)).rejects.toThrow(/permission/);
    expect((await asUser(id, (tx) => tx`select id, name from lens.my_projects()`)).map((r) => r.name)).toEqual(['Gracy Look']);
    // Row level security answers the same, whatever a page forgets to filter.
    for (const t of ['competitors', 'competitor_ads', 'sightings', 'own_ads', 'boards', 'board_items', 'saved_views', 'runs', 'settings', 'refreshes', 'outreach', 'members']) expect((await asUser(id, (tx) => tx.unsafe(`select brand_id from lens.${t}`))).filter((r) => r.brand_id !== g.id), t).toEqual([]);
    expect(await asUser(id, (tx) => tx`select id from core.brands`)).toHaveLength(0);
    // The client runs its own team, but cannot make or change an owner, or reach another company.
    const own = { brandId: g.id, userId: id, today: '2026-12-31' }, inv = { email: 'x@gracy.pk', level: 'creator' as const, seeMoney: false, brandIds: [g.id] };
    expect(await asSystem((tx) => team.createInvite(tx, own, [g.id], inv, false))).toBeTruthy();
    await expect(asSystem((tx) => team.createInvite(tx, own, [g.id], { ...inv, level: 'owner' }, false))).rejects.toThrow(/agency/);
    await expect(asSystem((tx) => team.createInvite(tx, own, [g.id], { ...inv, brandIds: [other.id] }, false))).rejects.toThrow(/manage/);
    await expect(asSystem((tx) => team.removeMember(tx, own, id, false))).rejects.toThrow(/agency/);
    // New password: only for an account that serves this agency's companies alone.
    await asSystem((tx) => team.resetPassword(tx, own, id, 'second password 2', [g.id, other.id, A.brandId]));
    expect((await asSystem((tx) => tx`select encrypted_password = extensions.crypt('second password 2', encrypted_password) as ok from auth.users where id = ${id}`))[0]!.ok).toBe(true);
    await expect(asSystem((tx) => team.resetPassword(tx, own, boss, 'second password 2', [g.id, other.id]))).rejects.toThrow(/elsewhere/);
    await asSystem((tx) => tx`insert into lens.members (brand_id, user_id, level) values (${B.brandId}, ${id}, 'client')`);
    await expect(asSystem((tx) => team.resetPassword(tx, own, id, 'third password 33', [g.id]))).rejects.toThrow(/elsewhere/);
    // An address that exists keeps its password.
    expect(await add({ name: 'Third', email: 'boss@other.pk', password: 'another password' })).toMatchObject({ existing: true });
    expect((await asSystem((tx) => tx`select encrypted_password = extensions.crypt('first password 1', encrypted_password) as ok from auth.users where id = ${boss}`))[0]!.ok).toBe(true);
  });

  it('keeps a company inside its credit limit and picks up a lost collection once', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date()), T = await makeTenant('Lens L'), x = { ...T, today }, asked: number[] = [];
    const source: AdSource = { name: 'Test', balance: async () => 1, findPage: async () => ({ page: null, credits: 1 }), transcript: async () => ({ text: null, credits: 0 }),
      brandAds: async (p, _d, most = 40) => { asked.push(most); return { name: `Page ${p}`, complete: false, credits: most, ads: [{ id: `${p}1`, format: 'image', status: 'active', launchedOn: '2026-12-01', seenOn: today, rank: 1, text: `Ad of ${p}` }] }; } };
    await asSystem(async (tx) => { await refresh.saveSource(tx, x, 'secret-key-1234567890', 100); await team.saveCredits(tx, x, { monthly: '5', perBrand: '3' }); for (const p of ['7770001', '7770002', '7770003']) await ingestCompetitor(tx, T.brandId, comp([], { competitor: { pageId: p, name: `Page ${p}` } })); });
    const run = await asSystem((tx) => refresh.openRefresh(tx, x, null));
    expect(await asSystem((tx) => refresh.lostRefresh(tx))).toBeNull();
    await asSystem((tx) => tx`update lens.refreshes set beat_at = now() - interval '11 minutes' where id = ${run}`);
    expect(await asSystem((tx) => refresh.lostRefresh(tx))).toBe(run); expect(await asSystem((tx) => refresh.lostRefresh(tx))).toBeNull();
    expect(await refresh.stepRefresh(run, { budgetMs: 20_000, source, media: async () => 'done', seconds: async () => null })).toBe('done');
    expect(asked).toEqual([3, 2]);
    expect(await asSystem((tx) => refresh.lastRefresh(tx, T.brandId))).toMatchObject({ status: 'done', credits: 5, left: 0, notes: expect.arrayContaining([expect.stringContaining('used up')]) });
    await expect(asSystem((tx) => refresh.openRefresh(tx, x, null))).rejects.toThrow(/used up/);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, asSystem, asUser, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { seedDemo } from '@/modules/supply/demo';
import { initializeGrowth, resetGrowthDemo, seedGrowthDemo } from '@/modules/growth/demo';
import { campaignIntelligence, commandCenter, creativeFatigue, readinessFor } from '@/modules/growth/engine';
import { growthAction } from '@/modules/growth/access';
import * as G from '@/modules/growth/operations';
import { createManualAccount, importAdCsv, importAttributionCsv } from '@/modules/growth/providers/csv';
import { saveMetaAccount, syncMetaAccount, verifyMetaAccount, type MetaDeps } from '@/modules/growth/providers/meta';
import { enqueueGrowthSnapshot } from '@/modules/growth/sheets';
import { runAlerts } from '@/modules/growth/alerts';
import { aiAvailability, rulesAnswer } from '@/modules/growth/intelligence';

const TODAY = '2026-12-09';
const RANGE = { from: '2026-11-10', to: TODAY };
let D: { orgId: string; brandId: string; userId: string };
const ctx = () => ({ brandId: D.brandId, userId: D.userId, today: TODAY });

beforeAll(async () => {
  D = await makeTenant('EE Growth Demo');
  await asSystem(async (tx) => {
    await tx`update core.brands set is_demo = true where id = ${D.brandId}`;
    await initializeBrandFinance(tx, D.brandId, 'PKR');
    await seedDemo(tx, ctx());
    await seedGrowthDemo(tx, ctx());
  });
}, 120000);

describe('demo seed', () => {
  it('creates 90+ days, the named campaigns and 20+ creatives', async () => {
    await asSystem(async (tx) => {
      const [d] = await tx`select min(day)::text as a, max(day)::text as b from growth.insights_daily where brand_id = ${D.brandId}`;
      expect(Date.parse(TODAY) - Date.parse(d!.a)).toBeGreaterThanOrEqual(89 * 86400000);
      const names = (await tx`select name from growth.campaigns where brand_id = ${D.brandId}`).map((r) => r.name as string);
      for (const n of ['Shilajit Resin Acquisition', 'Shilajit Gummies UGC', 'Moringa Product Launch', 'Wellness Product Bundles', 'Website Retargeting', 'Shilajit UAE Test'])
        expect(names).toContain(n);
      const [c] = await tx`select count(*)::int n from growth.creatives where brand_id = ${D.brandId}`;
      expect(c!.n).toBeGreaterThanOrEqual(20);
    });
  });

  it('produces the six scenarios from real profitability', async () => {
    await asSystem(async (tx) => {
      const ci = await campaignIntelligence(tx, D.brandId, RANGE, TODAY);
      const cls = Object.fromEntries(ci.map((c) => [c.c.name, c.cls]));
      expect(cls['Moringa Product Launch']).toBe('unprofitable');          // high RTO, low price
      expect(cls['Wellness Product Bundles']).toBe('unprofitable');        // good platform ROAS, negative contribution
      expect(cls['Shilajit Gummies UGC']).toBe('at_risk');                 // profitable, but stock runs out
      expect(cls['Shilajit UAE Test']).toBe('insufficient_data');
      const fatigue = await creativeFatigue(tx, D.brandId, TODAY);
      expect(fatigue.some((f) => f.status === 'confirmed')).toBe(true);
      expect((await readinessFor(tx, D.brandId, TODAY, { sku: 'FG-GUM-001', scale: 2 })).status).toBe('inventory_constraint');
      expect((await readinessFor(tx, D.brandId, TODAY, { sku: 'FG-MOR-100', scale: 2 })).status).toBe('optimize_first');
    });
  });

  it('keeps ROAS views apart and does not double count ad invoices booked in Profit', async () => {
    await asSystem(async (tx) => {
      const c = (await commandCenter(tx, D.brandId, RANGE, TODAY)).cur;
      expect(c.profitConnected).toBe(true);
      expect(c.adInvoicesBooked).toBeGreaterThan(0);
      // Marketing spend is ad spend (with tax) plus other marketing; booked ad invoices are a reconciliation figure only.
      expect(c.marketingSpend).toBe(c.adSpendWithTax + c.otherMarketing);
      expect(c.mer).not.toBeCloseTo(c.metaRoas ?? 0, 3);
      expect(c.deliveredRoas!).toBeLessThan(c.mer!);
      expect(c.deliveredOrders).toBeLessThanOrEqual(c.orders);
    });
  });

  it('reset refuses a non-demo brand, and re-seeding does not duplicate Profit postings', async () => {
    const real = await makeTenant('EE Real Brand');
    await asSystem((tx) => initializeGrowth(tx, real.brandId));
    await expect(asSystem((tx) => resetGrowthDemo(tx, { brandId: real.brandId, userId: real.userId, today: TODAY }))).rejects.toThrow(/demo workspace/);
    await expect(asSystem((tx) => seedGrowthDemo(tx, { brandId: real.brandId, userId: real.userId, today: TODAY }))).rejects.toThrow(/demo brand/);
    const count = () => asSystem(async (tx) => (await tx`select count(*)::int n from profit.journal_entries where brand_id = ${D.brandId}`)[0]!.n as number);
    const before = await count();
    await asSystem((tx) => resetGrowthDemo(tx, ctx()));
    expect(await count()).toBe(before);
  }, 120000);
});

describe('access and isolation', () => {
  it('hides one brand\'s marketing data from another tenant', async () => {
    const other = await makeTenant('Other Growth Brand');
    const seen = await asUser(other.userId, (tx) => tx`select count(*)::int n from growth.campaigns where brand_id = ${D.brandId}`);
    expect(seen[0]!.n).toBe(0);
    const mine = await asUser(D.userId, (tx) => tx`select count(*)::int n from growth.campaigns where brand_id = ${D.brandId}`);
    expect(mine[0]!.n).toBeGreaterThan(0);
    await expect(growthAction(other.userId, D.brandId, 'read', async () => 1)).rejects.toThrow(/permission/);
  });

  it('checks capabilities: operations can operate but not approve or see money (AI needs finance)', async () => {
    const ops = await addMember(D.orgId, 'operations');
    expect(await growthAction(ops, D.brandId, 'operate', async () => 'ok')).toBe('ok');
    await expect(growthAction(ops, D.brandId, 'approve', async () => 1)).rejects.toThrow(/permission/);
    await expect(growthAction(ops, D.brandId, 'finance', async () => 1)).rejects.toThrow(/permission/);
    await asSystem((tx) => tx`insert into growth.role_grants (brand_id, user_id, role) values (${D.brandId}, ${ops}, 'marketing_manager')`);
    expect(await growthAction(ops, D.brandId, 'approve', async () => 'ok')).toBe('ok');
  });

  it('works without an AI key, using deterministic rules', async () => {
    await asSystem(async (tx) => {
      const av = await aiAvailability(tx, D.brandId);
      expect(av.ok).toBe(false);
      const a = await rulesAnswer(tx, { brandId: D.brandId, today: TODAY, currency: 'PKR' }, 'media_buyer');
      expect(a).toMatch(/Growth health/);
    });
  });
});

describe('approvals and safety', () => {
  const campaign = () => asSystem(async (tx) => (await tx`select c.id, c.ad_account_id from growth.campaigns c where c.brand_id = ${D.brandId} and c.name = 'Shilajit Resin Acquisition'`)[0]!);

  it('enforces the account budget cap, person-only decisions and the emergency stop', async () => {
    const c = await campaign();
    await asSystem(async (tx) => {
      await tx`update growth.ad_accounts set max_daily_budget_minor = 5000000 where id = ${c.ad_account_id}`;
      await tx`update growth.campaigns set daily_budget_minor = 1000000 where id = ${c.id}`;
      await expect(G.proposeChange(tx, ctx(), { campaignId: c.id, kind: 'budget_change', proposedDailyBudget: 6000000, reason: 'Scale' })).rejects.toThrow(/maximum daily budget/);
    });
    const id = await asSystem((tx) => G.proposeChange(tx, ctx(), { campaignId: c.id, kind: 'budget_change', proposedDailyBudget: 1200000, reason: 'Scale 20%' }));
    await asSystem(async (tx) => {
      const [p] = await tx`select daily_exposure_change_minor::int x, status from growth.change_proposals where id = ${id}`;
      expect(p).toEqual({ x: 200000, status: 'pending' });
      await expect(G.decideProposal(tx, { ...ctx(), userId: null }, { proposalId: id, decision: 'approve' })).rejects.toThrow(/person/);
    });
    await asSystem((tx) => G.setEmergencyStop(tx, ctx(), true));
    await expect(asSystem((tx) => G.decideProposal(tx, ctx(), { proposalId: id, decision: 'approve' }))).rejects.toThrow(/Emergency stop/);
    await asSystem((tx) => G.setEmergencyStop(tx, ctx(), false));
    await asSystem((tx) => G.decideProposal(tx, ctx(), { proposalId: id, decision: 'approve' }));
    // Approval alone changes nothing on the campaign; a person applies it in Ads Manager and marks it executed.
    expect(await asSystem(async (tx) => Number((await tx`select daily_budget_minor from growth.campaigns where id = ${c.id}`)[0]!.daily_budget_minor))).toBe(1000000);
    await asSystem((tx) => G.decideProposal(tx, ctx(), { proposalId: id, decision: 'executed', note: 'Applied in Ads Manager' }));
    expect(await asSystem(async (tx) => Number((await tx`select daily_budget_minor from growth.campaigns where id = ${c.id}`)[0]!.daily_budget_minor))).toBe(1200000);
  });

  it('approves a creative only with every compliance item confirmed, and refuses personal data', async () => {
    await asSystem(async (tx) => {
      const id = await G.createCreative(tx, ctx(), { name: 'Morning ritual UGC', format: 'ugc_video', productSku: 'FG-SHJ-030' });
      const some = Object.fromEntries(G.COMPLIANCE_ITEMS.slice(1).map(([k]) => [k, true]));
      await expect(G.reviewCreative(tx, ctx(), { creativeId: id, decision: 'approve', checks: some })).rejects.toThrow(/No medical/);
      await G.reviewCreative(tx, ctx(), { creativeId: id, decision: 'approve', checks: { ...some, no_medical_claims: true } });
      expect((await tx`select approval_status from growth.creatives where id = ${id}`)[0]!.approval_status).toBe('approved');
      await expect(G.createCreative(tx, ctx(), { name: 'Call 0300 1234567 now', format: 'static', productSku: null })).rejects.toThrow();
    });
  });

  it('blocks a launch until the checklist is complete and Supply has released stock', async () => {
    await asSystem(async (tx) => {
      const all = Object.fromEntries(G.LAUNCH_CHECKS.map(([k]) => [k, true]));
      const plan = await G.createPlan(tx, ctx(), { kind: 'launch', title: 'Launch test', productSku: 'FG-SHJ-030' });
      await expect(G.advanceLaunch(tx, ctx(), { planId: plan, stage: 'launch', checks: {} })).rejects.toThrow(/Not ready/);
      await G.advanceLaunch(tx, ctx(), { planId: plan, stage: 'launch', checks: all });
      const none = await G.createPlan(tx, ctx(), { kind: 'launch', title: 'No stock', productSku: 'NO-SUCH-SKU' });
      await expect(G.advanceLaunch(tx, ctx(), { planId: none, stage: 'launch', checks: all })).rejects.toThrow(/no available/);
    });
  });

  it('dedupes knowledge documents and versions changed ones', async () => {
    await asSystem(async (tx) => {
      const body = 'Test one variable at a time. Judge creatives on contribution, not platform ROAS.';
      await G.addKnowledge(tx, ctx(), { title: 'Testing SOP', topic: 'testing', kind: 'sop', body });
      await expect(G.addKnowledge(tx, ctx(), { title: 'Copy', topic: 'testing', kind: 'sop', body: ` ${body}  ` })).rejects.toThrow(/already/);
      await G.addKnowledge(tx, ctx(), { title: 'Testing SOP', topic: 'testing', kind: 'sop', body: `${body} Wait for 30 conversions.` });
      const v = await tx`select max(version)::int v from growth.knowledge_docs where brand_id = ${D.brandId} and title = 'Testing SOP'`;
      expect(v[0]!.v).toBe(2);
      expect((await G.searchKnowledge(tx, D.brandId, 'contribution creatives')).length).toBeGreaterThan(0);
    });
  });

  it('upserts alerts without duplicates', async () => {
    await asSystem(async (tx) => {
      await runAlerts(tx, D.brandId, TODAY);
      const [a] = await tx`select count(*)::int n from growth.alerts where brand_id = ${D.brandId} and status <> 'resolved'`;
      await runAlerts(tx, D.brandId, TODAY);
      const [b] = await tx`select count(*)::int n from growth.alerts where brand_id = ${D.brandId} and status <> 'resolved'`;
      expect(a!.n).toBeGreaterThan(0);
      expect(b!.n).toBe(a!.n);
    });
  });

  it('queues Sheets rows once per change', async () => {
    await asSystem(async (tx) => {
      expect(await enqueueGrowthSnapshot(tx, D.brandId, TODAY)).toBeGreaterThan(0);
      expect(await enqueueGrowthSnapshot(tx, D.brandId, TODAY)).toBe(0);
    });
  });
});

describe('integrations', () => {
  let R: { orgId: string; brandId: string; userId: string };
  const rctx = () => ({ brandId: R.brandId, userId: R.userId, today: TODAY });
  beforeAll(async () => {
    R = await makeTenant('EE Live Brand');
    await asSystem((tx) => initializeGrowth(tx, R.brandId));
  });

  it('imports an ad CSV idempotently and refuses personal data', async () => {
    const csv = 'date,campaign_id,campaign_name,ad_id,ad_name,spend,impressions,clicks,link_clicks,purchases,purchase_value\n'
      + '2026-12-01,c1,Resin,a1,Hook A,1500.50,10000,200,150,5,15000\n2026-12-01,c1,Resin,a2,Hook B,500,4000,50,40,1,3000\n'
      + '2026-12-02,c1,Resin,a1,Hook A,1000,8000,100,90,2,6000\n2026-12-02,c2,jane@example.com,,,10,100,1,1,0,0\n';
    await asSystem(async (tx) => {
      const acc = await createManualAccount(tx, rctx(), { provider: 'meta', name: 'Meta export', currency: 'PKR' });
      const r1 = await importAdCsv(tx, rctx(), acc, csv);
      expect(r1.errors).toHaveLength(1);
      const sum = async () => (await tx`select count(*)::int n, sum(spend_brand_minor)::bigint s from growth.insights_daily where brand_id = ${R.brandId} and level = 'campaign'`)[0]!;
      const a = await sum();
      expect(Number(a.s)).toBe(300050);
      await importAdCsv(tx, rctx(), acc, csv);
      expect(await sum()).toEqual(a);
    });
  });

  it('connects Meta only after a real authenticated call, and syncs idempotently', async () => {
    let fail = true, rate = false;
    const rows = (level: string) => [{ date_start: '2026-12-08', date_stop: '2026-12-08', account_currency: 'PKR', campaign_id: '9001', campaign_name: 'Live Resin', spend: '2000.00', impressions: '12000',
      clicks: '300', inline_link_clicks: '200', actions: [{ action_type: 'omni_purchase', value: '6' }, { action_type: 'purchase', value: '6' }], action_values: [{ action_type: 'omni_purchase', value: '18000' }],
      ...(level === 'ad' ? { adset_id: '81', adset_name: 'Broad', ad_id: '71', ad_name: 'Hook A' } : {}) }];
    const fakeFetch = (async (input: URL | string) => {
      const u = new URL(String(input));
      if (fail) return new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token', code: 190 } }), { status: 401 });
      if (rate) return new Response(JSON.stringify({ error: { message: 'Too many calls', code: 17 } }), { status: 400 });
      if (u.pathname.endsWith('/insights')) return Response.json({ data: rows(u.searchParams.get('level')!), paging: {} });
      return Response.json({ name: 'EE Live', currency: 'PKR', timezone_name: 'Asia/Karachi', account_status: 1 });
    }) as typeof fetch;
    const deps: MetaDeps = { fetch: fakeFetch, base: 'https://graph.test', version: 'v27.0', sleep: async () => {} };
    await asSystem(async (tx) => {
      const id = await saveMetaAccount(tx, rctx(), { actId: '1234567890', token: 'EAAB-test-token-not-real-0123456789' });
      // The token is stored encrypted, never in plain text.
      const [s] = await tx`select ciphertext from core.integration_secrets where owner_kind = 'connection' and name = 'access_token' and brand_id = ${R.brandId}`;
      expect(String(s!.ciphertext)).not.toContain('EAAB-test');
      expect((await verifyMetaAccount(tx, id, deps)).ok).toBe(false);
      expect((await tx`select status from growth.ad_accounts where id = ${id}`)[0]!.status).toBe('error');
      expect(await syncMetaAccount(tx, id, deps, { today: TODAY })).toHaveProperty('skipped');
      fail = false;
      expect((await verifyMetaAccount(tx, id, deps)).ok).toBe(true);
      await syncMetaAccount(tx, id, deps, { today: TODAY });
      await syncMetaAccount(tx, id, deps, { today: TODAY });
      const ins = await tx`select level, purchases::float8 p, spend_minor::int s from growth.insights_daily where brand_id = ${R.brandId} and day = '2026-12-08' order by level`;
      expect(ins).toEqual([{ level: 'ad', p: 6, s: 200000 }, { level: 'campaign', p: 6, s: 200000 }]);
      rate = true;
      expect(await syncMetaAccount(tx, id, deps, { today: TODAY })).toHaveProperty('error');
      expect((await tx`select status from growth.ad_accounts where id = ${id}`)[0]!.status).toBe('connected');
    });
  });

  it('imports order attribution against Track orders without personal data', async () => {
    await asSystem(async (tx) => {
      const [o] = await tx`insert into track.orders (brand_id, external_id, order_number, placed_at, currency, total_amount)
        values (${R.brandId}, '777001', '#5001', now(), 'PKR', 2999) returning id`;
      const r = await importAttributionCsv(tx, rctx(), 'order_number,utm_source,utm_medium,utm_campaign\n#5001,facebook,paid,live resin\n#9999,google,cpc,x\n#5001,facebook,paid,jane@example.com\n');
      expect(r.matched).toBe(1);
      expect(r.unmatched).toBe(1);
      expect(r.errors).toHaveLength(1);
      const [a] = await tx`select channel from growth.order_attribution where order_id = ${o!.id}`;
      expect(a!.channel).toBe('meta');
    });
  });

  it('refuses UTM links that carry personal data', async () => {
    await expect(asSystem((tx) => G.saveUtm(tx, rctx(), { baseUrl: 'https://shop.example/?email=a@b.co', source: 'meta', medium: 'paid', campaign: 'x' }))).rejects.toThrow(/personal/);
  });
});

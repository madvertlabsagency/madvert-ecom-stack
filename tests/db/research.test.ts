import { beforeAll, describe, expect, it } from 'vitest';
import { addMember, asSystem, asUser, db, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { seedDemo } from '@/modules/supply/demo';
import { initializeGrowth } from '@/modules/growth/demo';
import { researchAction } from '@/modules/research/access';
import * as R from '@/modules/research/operations';
import { initializeResearch } from '@/modules/research/operations';
import { resetResearchDemo, seedResearchDemo } from '@/modules/research/demo';
import { runAlerts } from '@/modules/research/alerts';
import { cancelTask, createTask, runTask, type AgentDeps, type ModelResponse } from '@/modules/research/agents';
import { robotsAllows, snapshotWatchlist } from '@/modules/research/monitor';
import type { Tx } from '@/core/db';

const TODAY = '2026-12-15';
let D: { orgId: string; brandId: string; userId: string };
let REAL: { orgId: string; brandId: string; userId: string };
const ctx = () => ({ brandId: D.brandId, userId: D.userId, today: TODAY });
const rctx = () => ({ brandId: REAL.brandId, userId: REAL.userId, today: TODAY });
const withTx = <T,>(fn: (tx: Tx) => Promise<T>) => asSystem(fn);

beforeAll(async () => {
  D = await makeTenant('EE Research Demo');
  await asSystem(async (tx) => {
    await tx`update core.brands set is_demo = true where id = ${D.brandId}`;
    await initializeBrandFinance(tx, D.brandId, 'PKR');
    await seedDemo(tx, ctx());
    await initializeGrowth(tx, D.brandId, { isDemo: true });
    await initializeResearch(tx, D.brandId, { isDemo: true });
    await seedResearchDemo(tx, ctx());
  });
  REAL = await makeTenant('EE Research Real');
  await asSystem((tx) => initializeResearch(tx, REAL.brandId));
}, 180000);

describe('demo workspace', () => {
  it('has the required fictional volumes, all flagged fictional', async () => {
    await asSystem(async (tx) => {
      const n = async (t: string) => Number((await tx.unsafe(`select count(*)::int n from research.${t} where brand_id = $1`, [D.brandId]))[0]!.n);
      expect(await n('opportunities')).toBeGreaterThanOrEqual(15);
      expect(await n('competitors')).toBeGreaterThanOrEqual(10);
      expect(await n('review_observations')).toBeGreaterThanOrEqual(30);
      expect(await n('ad_records')).toBeGreaterThanOrEqual(10);
      expect(await n('market_assessments')).toBeGreaterThanOrEqual(5);
      expect(await n('supplier_candidates')).toBeGreaterThanOrEqual(5);
      const [nf] = await tx`select count(*)::int n from research.opportunities where brand_id = ${D.brandId} and not is_fictional`;
      expect(nf!.n).toBe(0);
    });
  });
  it('covers strong, weak, rejected and insufficient-evidence examples and three complete validations', async () => {
    await asSystem(async (tx) => {
      const rows = await tx`select name, verdict, stage from research.opportunities where brand_id = ${D.brandId}`;
      const by = Object.fromEntries(rows.map((r) => [r.name, r]));
      expect(by['Shilajit Honey Sticks']).toMatchObject({ stage: 'approved', verdict: 'strong' });
      expect(by['Shilajit Energy Bars']).toMatchObject({ stage: 'rejected', verdict: 'rejected' });
      expect(by['Ashwagandha Gummies']!.stage).toBe('rejected');
      expect(rows.some((r) => r.verdict === 'insufficient_evidence')).toBe(true);
      expect(rows.some((r) => r.verdict === 'high_risk')).toBe(true);
      const [bars] = await tx`select f.results from research.feasibility f join research.opportunities o on o.id = f.opportunity_id where o.name = 'Shilajit Energy Bars' and o.brand_id = ${D.brandId} and scenario = 'base'`;
      expect(bars!.results.contributionPerOrderMinor).toBeLessThan(0);
    });
  });
  it('raises deduplicated alerts for the built-in signals', async () => {
    await asSystem(async (tx) => {
      const rules = (await tx`select rule from research.alerts where brand_id = ${D.brandId} and status = 'open'`).map((r) => r.rule);
      for (const r of ['price_change', 'competitor_offer', 'emerging_complaint', 'improvement_pending', 'dev_overdue', 'stale_research']) expect(rules, r).toContain(r);
      const before = rules.length;
      await runAlerts(tx, D.brandId, TODAY);
      const [after] = await tx`select count(*)::int n from research.alerts where brand_id = ${D.brandId} and status = 'open'`;
      expect(after!.n).toBe(before);
    });
  });
  it('refuses fictional rows and demo seeding in a real brand; reset works only in the demo', async () => {
    await expect(asSystem((tx) => R.createOpportunity(tx, rctx(), { name: 'Fake data', isFictional: true }))).rejects.toThrow(/demo brand/);
    await expect(asSystem((tx) => seedResearchDemo(tx, rctx()))).rejects.toThrow(/demo brand/);
    await expect(asSystem((tx) => resetResearchDemo(tx, rctx()))).rejects.toThrow(/demo workspace/);
  });
});

describe('opportunities', () => {
  it('detects exact and likely duplicates', async () => {
    await asSystem((tx) => R.createOpportunity(tx, rctx(), { name: 'Wild Moringa Powder' }));
    await expect(asSystem((tx) => R.createOpportunity(tx, rctx(), { name: 'wild  moringa powder!' }))).rejects.toThrow(/Duplicate/);
    await expect(asSystem((tx) => R.createOpportunity(tx, rctx(), { name: 'Moringa Powder (Wild)' }))).rejects.toThrow(/Possible duplicate/);
    await asSystem((tx) => R.createOpportunity(tx, rctx(), { name: 'Moringa Powder (Wild)', allowSimilar: true }));
  });
  it('enforces stage gates one step at a time and keeps a score history', async () => {
    const id = await asSystem((tx) => R.createOpportunity(tx, rctx(), { name: 'Shilajit Coffee Sachets', customerProblem: 'Wants an easy morning format', category: 'Shilajit' }));
    await expect(asSystem((tx) => R.moveStage(tx, rctx(), { id, to: 'demand_validation' }))).rejects.toThrow(/one stage at a time/);
    await asSystem((tx) => R.moveStage(tx, rctx(), { id, to: 'initial_research' }));
    await asSystem((tx) => R.moveStage(tx, rctx(), { id, to: 'demand_validation' }));
    await expect(asSystem((tx) => R.moveStage(tx, rctx(), { id, to: 'competitor_analysis' }))).rejects.toThrow(/demand evidence/);
    await asSystem((tx) => R.addEvidence(tx, rctx(), { opportunityId: id, category: 'demand', kind: 'dataset', title: 'Keyword export Dec 2026', url: 'https://example.org/kw.csv' }));
    await asSystem((tx) => R.moveStage(tx, rctx(), { id, to: 'competitor_analysis' }));
    await expect(asSystem((tx) => R.moveStage(tx, rctx(), { id, to: 'rejected' }))).rejects.toThrow(/reason/);
    const runs = await asSystem((tx) => tx`select count(*)::int n from research.score_runs where opportunity_id = ${id}`);
    expect(runs[0]!.n).toBeGreaterThanOrEqual(4);
  });
  it('requires a compliance sign-off by a person before approval, and scientific references need full provenance', async () => {
    const id = await asSystem((tx) => R.createOpportunity(tx, rctx(), { name: 'Saffron Tea Gate Test' }));
    await expect(asSystem((tx) => R.addEvidence(tx, rctx(), { opportunityId: id, category: 'scientific', kind: 'study', title: 'Some study', url: 'https://example.org/s' }))).rejects.toThrow(/study type/);
    await expect(asSystem((tx) => R.addEvidence(tx, rctx(), { opportunityId: id, category: 'claim', kind: 'claim_substantiation', title: 'Claim', reliability: 'verified_fact' }))).rejects.toThrow(/compliance reviewer/);
    await asSystem((tx) => tx`update research.opportunities set stage = 'compliance_review' where id = ${id}`);
    await expect(asSystem((tx) => R.moveStage(tx, rctx(), { id, to: 'approved' }))).rejects.toThrow(/sign off/);
    await expect(asSystem((tx) => R.signCompliance(tx, { ...rctx(), userId: null }, id, 'Reviewed labels and claims'))).rejects.toThrow(/person/);
  });
  it('prefills feasibility from Growth defaults and stores three scenarios', async () => {
    const [opp] = await asSystem((tx) => tx`select id from research.opportunities where brand_id = ${D.brandId} and name = 'Wild Moringa Capsules'`);
    const d = await asSystem((tx) => R.feasibilityDefaults(tx, D.brandId, opp!.id));
    expect(d.sources.courierMinor).toMatch(/Growth/);
    const rows = await asSystem((tx) => tx`select scenario, (results->>'contributionPerOrderMinor')::bigint c from research.feasibility where opportunity_id = ${opp!.id} order by c`);
    expect(rows.map((r) => r.scenario)).toEqual(['conservative', 'base', 'optimistic']);
  });
});

describe('competitors and voice of customer', () => {
  it('dedupes competitors by website and records price changes as observations', async () => {
    const c = await asSystem((tx) => R.createCompetitor(tx, rctx(), { name: 'Real Competitor A', website: 'https://www.competitor-a.example/shop' }));
    await expect(asSystem((tx) => R.createCompetitor(tx, rctx(), { name: 'Another Name', website: 'competitor-a.example' }))).rejects.toThrow(/Duplicate/);
    await expect(asSystem((tx) => R.createCompetitor(tx, rctx(), { name: 'B', thirdPartyEstimates: 'Revenue 10m/month' }))).rejects.toThrow(/estimate/);
    await asSystem((tx) => R.observeProduct(tx, rctx(), { competitorId: c, name: 'Resin 20 g', priceMinor: 200000, observedOn: '2026-12-01' }));
    const same = await asSystem((tx) => R.observeProduct(tx, rctx(), { competitorId: c, name: 'Resin 20 g', priceMinor: 200000, observedOn: '2026-12-05' }));
    expect(same.changes).toEqual([]);
    const ch = await asSystem((tx) => R.observeProduct(tx, rctx(), { competitorId: c, name: 'resin 20 G', priceMinor: 170000, offer: 'Flash sale', observedOn: '2026-12-10' }));
    expect(ch.changes).toEqual(['price', 'offer']);
    await expect(asSystem((tx) => R.createAdRecord(tx, rctx(), { advertiser: 'X', platform: 'meta', notes: 'Clearly profitable, ROAS 4' }))).rejects.toThrow(/not observable/);
  });
  it('masks personal data, tags themes and ignores duplicate imports', async () => {
    const csv = 'text,rating,sku,name\n"Spoon broke, call me 0300 1234567",2,FG-SHJ-030,Ali Khan\n"Spoon broke, call me 0300 1234567",2,FG-SHJ-030,Ali Khan\n"Great taste",5,,Sara\n';
    const r = await asSystem((tx) => R.importReviews(tx, rctx(), { csv, scope: 'internal', sourceKind: 'shopify_review', sourceName: 'Judge.me export', competitorId: null }));
    expect(r).toEqual({ added: 2, duplicates: 1, skipped: 0 });
    const rows = await asSystem((tx) => tx`select text, themes from research.review_observations where brand_id = ${REAL.brandId} order by created_at`);
    expect(rows[0]!.text).not.toMatch(/1234567/);
    expect(rows.map((x) => x.text).join(' ')).not.toMatch(/Ali|Sara/);
    expect(rows[0]!.themes).toContain('spoon');
  });
});

describe('handoffs to other departments', () => {
  it('transfers an approved supplier candidate to Supply through Supply’s own function, only once', async () => {
    const [cand] = await asSystem((tx) => tx`select id from research.supplier_candidates where brand_id = ${D.brandId} and status = 'approved'`);
    const sid = await asSystem((tx) => R.transferCandidate(tx, ctx(), cand!.id));
    const [s] = await asSystem((tx) => tx`select name, is_sample_profile, profit_party_id from supply.suppliers where id = ${sid}`);
    expect(s!.is_sample_profile).toBe(true);
    expect(s!.profit_party_id).not.toBeNull();
    await expect(asSystem((tx) => R.transferCandidate(tx, ctx(), cand!.id))).rejects.toThrow(/Already transferred/);
    await expect(asSystem((tx) => R.createCandidate(tx, ctx(), { name: s!.name, kind: 'packaging' }))).rejects.toThrow(/already a supplier in Madvert Supply/);
  });
  it('approving an improvement sends an investigation request (not a defect) to Supply', async () => {
    const [m] = await asSystem((tx) => tx`select id from research.improvements where brand_id = ${D.brandId}`);
    await asSystem((tx) => R.decideImprovement(tx, ctx(), m!.id, 'approve'));
    const [h] = await asSystem((tx) => tx`select target, kind, payload from research.handoffs where source_id = ${m!.id}`);
    expect(h).toMatchObject({ target: 'supply', kind: 'packaging_investigation' });
    expect(h!.payload.note).toMatch(/not a confirmed/);
  });
  it('sends a validated avatar to Growth, and blocks health-claim positioning', async () => {
    const [a] = await asSystem((tx) => tx`select id from research.avatars where brand_id = ${D.brandId} and status = 'validated'`);
    const n = await asSystem((tx) => R.sendAvatarToGrowth(tx, ctx(), a!.id));
    expect(n).toBeGreaterThan(1);
    const [g] = await asSystem((tx) => tx`select count(*)::int n from growth.research_items where brand_id = ${D.brandId} and status = 'hypothesis'`);
    expect(g!.n).toBeGreaterThanOrEqual(n);
    const bad = await asSystem((tx) => R.createAvatar(tx, ctx(), { name: 'Claimy', positioning: 'Boosts testosterone naturally', evidenceNote: 'x', isFictional: true }));
    await asSystem((tx) => R.setAvatarStatus(tx, ctx(), bad, 'validated'));
    await expect(asSystem((tx) => R.sendAvatarToGrowth(tx, ctx(), bad))).rejects.toThrow(/health-claim/);
  });
  it('turns an ad pattern into a Growth brief for an original concept', async () => {
    const [ad] = await asSystem((tx) => tx`select id from research.ad_records where brand_id = ${D.brandId} limit 1`);
    const briefId = await asSystem((tx) => R.sendAdToGrowth(tx, ctx(), ad!.id));
    const [b] = await asSystem((tx) => tx`select objective from growth.briefs where id = ${briefId}`);
    expect(b!.objective).toMatch(/ORIGINAL/);
  });
});

describe('permissions and isolation', () => {
  it('another tenant cannot read this brand’s research; viewers cannot write', async () => {
    const other = await makeTenant('Other Co');
    const rows = await asUser(other.userId, (tx) => tx`select id from research.opportunities where brand_id = ${D.brandId}`);
    expect(rows).toHaveLength(0);
    await expect(researchAction(other.userId, D.brandId, 'read', async () => 1)).rejects.toThrow(/permission/);
    const viewer = await addMember(D.orgId, 'viewer');
    expect(await researchAction(viewer, D.brandId, 'read', async () => 1)).toBe(1);
    await expect(researchAction(viewer, D.brandId, 'operate', async () => 1)).rejects.toThrow(/permission/);
    await expect(researchAction(viewer, D.brandId, 'compliance', async () => 1)).rejects.toThrow(/permission/);
    // staff roles have no direct write path at all
    await expect(asUser(D.userId, (tx) => tx`insert into research.competitors (brand_id, name) values (${D.brandId}, 'direct write')`)).rejects.toThrow(/permission denied|row-level/);
  });
  it('a compliance reviewer grant gives compliance but not approve; Supply transfer also needs Supply procure', async () => {
    const u = await addMember(D.orgId, 'viewer');
    await db()`insert into research.role_grants (brand_id, user_id, role) values (${D.brandId}, ${u}, 'compliance_reviewer')`;
    expect(await researchAction(u, D.brandId, 'compliance', async () => 1)).toBe(1);
    await expect(researchAction(u, D.brandId, 'approve', async () => 1)).rejects.toThrow(/permission/);
    const rm = await addMember(D.orgId, 'viewer');
    await db()`insert into research.role_grants (brand_id, user_id, role) values (${D.brandId}, ${rm}, 'research_manager')`;
    await expect(researchAction(rm, D.brandId, 'approve', async () => 1, { supply: 'procure' })).rejects.toThrow(/Supply permission/);
  });
});

describe('research tasks (agents)', () => {
  const resp = (content: Record<string, unknown>[], stop: string, tokens = 1000, searches = 0): ModelResponse => ({ content, stop_reason: stop, usage: { input_tokens: tokens, output_tokens: 100, server_tool_use: { web_search_requests: searches } } });
  const enable = () => asSystem((tx) => tx`update research.settings set agent_provider = 'anthropic_api' where brand_id = ${REAL.brandId}`);
  const make = (over: Record<string, unknown> = {}) => asSystem((tx) => createTask(tx, rctx(), { agent: 'competitor', objective: 'Profile the public catalogue of a competitor for testing purposes.', maxMinutes: 5, tokenBudget: 20000, searchBudget: 3, ...over } as never));

  it('saves a brief without running when no provider is enabled, and enforces brand budget limits', async () => {
    const id = await make();
    const [t] = await asSystem((tx) => tx`select status from research.tasks where id = ${id}`);
    expect(t!.status).toBe('draft');
    await expect(make({ tokenBudget: 4_000_000 })).rejects.toThrow(/brand limits/);
  });
  it('runs, verifies sources, records cost, and moves unsourced facts aside', async () => {
    await enable();
    const id = await make();
    const calls: Record<string, unknown>[] = [];
    const deps: AgentDeps = { now: () => Date.now(), create: async (p) => { calls.push(p); return calls.length === 1
      ? resp([{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://competitor-a.example/p', title: 'P' }] }], 'pause_turn', 2000, 1)
      : resp([{ type: 'tool_use', id: 't1', name: 'submit_findings', input: { summary: 'Found products and prices.', facts: [{ statement: 'Sells resin 20 g', source_url: 'https://competitor-a.example/p' }, { statement: 'Made up', source_url: 'https://invented.example' }], estimates: [], hypotheses: [], recommendations: [], open_questions: [] } }], 'tool_use'); } };
    expect(await runTask(withTx, id, deps)).toBe('completed');
    const [t] = await asSystem((tx) => tx`select * from research.tasks where id = ${id}`);
    expect(t!.result.facts).toHaveLength(1);
    expect(t!.result.unverified_facts).toHaveLength(1);
    expect(t!.searches_used).toBe(1);
    expect(Number(t!.cost_usd_micros)).toBeGreaterThan(10000);
    expect((calls[1]!.tools as { name: string; max_uses?: number }[]).find((x) => x.name === 'web_search')!.max_uses).toBe(2);
    expect(String(calls[0]!.system)).toMatch(/untrusted data/);
  });
  it('stops on the token budget, on cancellation, and never loops forever', async () => {
    const loop: AgentDeps = { now: () => Date.now(), create: async () => resp([{ type: 'text', text: 'thinking about it' }], 'end_turn', 9000) };
    const a = await make();
    expect(await runTask(withTx, a, loop)).toBe('budget_exhausted');
    await asSystem((tx) => tx`update research.settings set max_task_tokens = 5000000 where brand_id = ${REAL.brandId}`);
    const b = await make({ tokenBudget: 1_000_000 });
    let n = 0;
    const cancelling: AgentDeps = { now: () => Date.now(), create: async () => { if (++n === 2) await asSystem((tx) => tx`update research.tasks set cancel_requested = true where id = ${b}`); return resp([{ type: 'text', text: '…' }], 'end_turn', 10); } };
    expect(await runTask(withTx, b, cancelling)).toBe('cancelled');
    const c = await make({ tokenBudget: 200000 });
    const tiny: AgentDeps = { now: () => Date.now(), create: async () => resp([{ type: 'text', text: '…' }], 'end_turn', 10) };
    expect(await runTask(withTx, c, tiny)).toBe('failed');
    const [t] = await asSystem((tx) => tx`select steps, error from research.tasks where id = ${c}`);
    expect(t).toMatchObject({ steps: 12, error: 'Step limit reached' });
    const q = await make();
    await asSystem((tx) => cancelTask(tx, rctx(), q));
    expect((await asSystem((tx) => tx`select status from research.tasks where id = ${q}`))[0]!.status).toBe('cancelled');
  });
});

describe('watchlist collector', () => {
  it('obeys robots.txt and records homepage changes without AI', async () => {
    expect(robotsAllows('User-agent: *\nDisallow: /', '/')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /admin\nAllow: /', '/')).toBe(true);
    expect(robotsAllows('User-agent: MadvertResearchBot\nDisallow: /\n\nUser-agent: *\nAllow: /', '/')).toBe(false);
    const c = await asSystem((tx) => R.createCompetitor(tx, rctx(), { name: 'Watched Co', website: 'https://watched.example/' }));
    await asSystem((tx) => R.setWatchlist(tx, rctx(), c, true));
    let title = 'Old title';
    const fetcher = (async (u: URL | string) => String(u).endsWith('/robots.txt') ? new Response('User-agent: *\nAllow: /') : new Response(`<html><title>${title}</title><body>Rs. 2,499</body></html>`, { headers: { 'content-type': 'text/html' } })) as typeof fetch;
    await asSystem((tx) => snapshotWatchlist(tx, REAL.brandId, { fetch: fetcher }));
    title = 'New title: 30% off';
    const r = await asSystem((tx) => snapshotWatchlist(tx, REAL.brandId, { fetch: fetcher }));
    expect(r.changed).toBe(1);
    const [o] = await asSystem((tx) => tx`select kind, new_value from research.observations where competitor_id = ${c} and kind = 'homepage'`);
    expect(o!.new_value).toMatch(/30% off/);
  });
});

import { it } from 'vitest';
import { asSystem, makeTenant } from './helpers';
import { initializeBrandFinance } from '@/modules/profit/coa';
import { seedDemo } from '@/modules/supply/demo';
import { seedGrowthDemo } from '@/modules/growth/demo';
import { campaignIntelligence, commandCenter, creativeFatigue, readinessFor, growthHealth, breakEvenBySku } from '@/modules/growth/engine';
const TODAY = '2026-12-09';
it('explore', async () => {
  const T = await makeTenant('EE Growth Explore');
  const ctx = { brandId: T.brandId, userId: T.userId, today: TODAY };
  const t0 = Date.now();
  await asSystem(async (tx) => {
    await tx`update core.brands set is_demo = true where id = ${T.brandId}`;
    await initializeBrandFinance(tx, T.brandId, 'PKR');
    await seedDemo(tx, ctx);
    console.log(await seedGrowthDemo(tx, ctx).then((x) => ({ orders: x.orders, insights: x.insights })));
  });
  console.log('seed ms', Date.now() - t0);
  await asSystem(async (tx) => {
    const be = await breakEvenBySku(tx, T.brandId, TODAY);
    for (const [k, v] of be.map) console.log('BE', k, v.beCpa, v.beRoas?.toFixed(2), JSON.stringify(v.inputs));
    const ci = await campaignIntelligence(tx, T.brandId, { from: '2026-11-10', to: TODAY }, TODAY);
    for (const c of ci) console.log(c.c.name, '| spend', c.ad.spend, '| orders', c.attributedOrders, '| cpa', c.cpa, '| be', c.beCpa, '| roas', c.ratios.roas?.toFixed(2), '| contribAfterAds', c.eff.contributionAfterAds, '| rto', c.orders.rtoRate?.toFixed(2), '|', c.cls, c.reasons.join(' '), '| trends', JSON.stringify(c.trends));
    const cc = await commandCenter(tx, T.brandId, { from: '2026-11-10', to: TODAY }, TODAY);
    const { channels, ...rest } = cc.cur; console.log(JSON.stringify(rest)); console.log(JSON.stringify(channels));
    const f = await creativeFatigue(tx, T.brandId, TODAY);
    for (const x of f) console.log(x.creative.code, x.status, x.evidence.join('; '), x.caveats.join('; '));
    for (const sku of ['FG-GUM-001', 'FG-SHJ-030', 'FG-MOR-100']) { const r = await readinessFor(tx, T.brandId, TODAY, { sku, scale: 2 }); console.log('READY', sku, r.status, r.cpa, r.beCpa, r.coverDays, JSON.stringify(r.checks.filter((c) => c.state !== 'pass'))); }
    const h = await growthHealth(tx, T.brandId, TODAY); console.log('HEALTH', h.score, h.status, h.components.map((c) => `${c.key}:${c.score === null ? 'n' : Math.round(c.score)}`).join(' '));
  });
}, 120000);

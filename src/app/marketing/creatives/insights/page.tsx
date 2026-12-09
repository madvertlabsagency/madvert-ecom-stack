import { requireGrowth } from '@/modules/growth/context';
import { read, periodFrom } from '@/modules/growth/page-data';
import { creativePerformance, durationBucket, groupCreatives } from '@/modules/growth/engine';
import type { CreativeRow } from '@/modules/growth/engine';
import { PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Money, MoneyNotice, Pct, Section } from '@/components/growth/ui';
import { HBars } from '@/components/growth/charts';
import { PeriodTabs } from '@/components/growth/period';

export const metadata = { title: 'Creative intelligence' };
const DIMS: [string, string, (c: CreativeRow) => string | null][] = [
  ['hook_type', 'Hook type', (c) => c.hook_type], ['angle', 'Angle', (c) => c.angle], ['format', 'Format', (c) => c.format.replace(/_/g, ' ')], ['creator', 'Creator', (c) => c.creator],
  ['offer', 'Offer', (c) => c.offer ?? 'No offer'], ['duration', 'Video length', durationBucket], ['language', 'Language', (c) => c.language], ['stage', 'Awareness stage', (c) => c.awareness_stage], ['product', 'Product', (c) => c.product_sku],
];

export default async function CreativeInsights({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const period = periodFrom({ p: sp.p ?? '90' }, staff.today);
  const perf = await read(staff, (tx) => creativePerformance(tx, staff.brand.id, period));
  const dim = DIMS.find((d) => d[0] === sp.by) ?? DIMS[0]!;
  const groups = groupCreatives(perf, dim[2]);
  const withSpend = perf.filter((p) => p.ad.spend > 0);
  const winners = withSpend.filter((p) => p.orders >= 10 && p.contributionAfterAds !== null && p.contributionAfterAds > 0).sort((a, b) => (b.contributionAfterAds ?? 0) - (a.contributionAfterAds ?? 0)).slice(0, 6);
  const losers = withSpend.filter((p) => p.contributionAfterAds !== null && p.contributionAfterAds < 0 && p.ad.spend > 300000).sort((a, b) => (a.contributionAfterAds ?? 0) - (b.contributionAfterAds ?? 0)).slice(0, 6);
  return (
    <>
      <PageHeader title="Creative intelligence" description="Which hooks, angles, formats and creators produce profitable orders, not just clicks. Groups need spend to appear; small groups are noisy." actions={<PeriodTabs path="/marketing/creatives/insights" current={period.key} extra={`&by=${dim[0]}`} />} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <nav className="mb-4 flex flex-wrap gap-1 text-xs font-semibold">{DIMS.map(([k, l]) => <a key={k} href={`/marketing/creatives/insights?p=${period.key}&by=${k}`} className={`rounded-md border border-line px-2.5 py-1 ${dim[0] === k ? 'bg-navy text-white' : ''}`}>{l}</a>)}</nav>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title={`Cost per order by ${dim[1].toLowerCase()}`} description="Lower is better. Spend ÷ store orders of the creatives in the group.">
          <div className="p-4">{hide ? <p className="text-xs text-muted">Hidden for your role.</p> : <HBars money cur={cur} data={groups.filter((g) => g.cpa !== null).map((g) => ({ label: g.key, value: g.cpa! }))} />}</div>
        </Section>
        <Section title={`Link CTR by ${dim[1].toLowerCase()}`}>
          <div className="p-4"><HBars unit="%" data={groups.filter((g) => g.ratios.ctr !== null).map((g) => ({ label: g.key, value: g.ratios.ctr! * 100 }))} /></div>
        </Section>
      </div>
      <Section title={`By ${dim[1].toLowerCase()}`}>
        <Help><p>Contribution after ads uses each order&apos;s real product cost, logistics and RTO, minus the creative&apos;s ad spend incl. tax. A group with fewer than 10 orders is a hint, not a result: test it.</p></Help>
        <Table><thead><tr><Th>{dim[1]}</Th><Th className="text-right">Creatives</Th><Th className="text-right">Spend</Th><Th className="text-right">CTR</Th><Th className="text-right">Hook rate</Th><Th className="text-right">Orders</Th><Th className="text-right">CPA</Th><Th className="text-right">Contribution after ads</Th></tr></thead>
          <tbody>{groups.map((g) => <tr key={g.key}><Td className="capitalize">{g.key}{g.orders < 10 && <span className="ml-1 text-[10px] text-muted">(few orders)</span>}</Td><Td className="text-right">{g.creatives}</Td><Td className="text-right"><Money v={g.ad.spend} cur={cur} hide={hide} /></Td><Td className="text-right"><Pct v={g.ratios.ctr} d={2} /></Td><Td className="text-right"><Pct v={g.ratios.hookRate} d={0} /></Td><Td className="text-right">{g.orders}</Td><Td className="text-right"><Money v={g.cpa} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={g.contributionKnown ? g.contribution : null} cur={cur} hide={hide} signed /></Td></tr>)}</tbody></Table>
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Winning creatives" description="At least 10 orders and positive contribution after ads.">
          <Table><tbody>{winners.map((p) => <tr key={p.creative.id}><Td><a className="font-semibold text-electric" href={`/marketing/creatives/${p.creative.id}`}>{p.creative.code}</a> {p.creative.name}<div className="text-[11px] text-muted">{p.creative.hook}</div></Td><Td className="text-right"><Money v={p.contributionAfterAds} cur={cur} hide={hide} signed /></Td></tr>)}
            {winners.length === 0 && <tr><Td className="text-muted">None qualifies yet.</Td></tr>}</tbody></Table>
        </Section>
        <Section title="Losing money" description="Spent more than 3,000 and contribution after ads is negative.">
          <Table><tbody>{losers.map((p) => <tr key={p.creative.id}><Td><a className="font-semibold text-electric" href={`/marketing/creatives/${p.creative.id}`}>{p.creative.code}</a> {p.creative.name}</Td><Td className="text-right"><Money v={p.contributionAfterAds} cur={cur} hide={hide} signed /></Td></tr>)}
            {losers.length === 0 && <tr><Td className="text-muted">None.</Td></tr>}</tbody></Table>
        </Section>
      </div>
    </>
  );
}

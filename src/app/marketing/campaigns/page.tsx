import { requireGrowth } from '@/modules/growth/context';
import { read, periodFrom } from '@/modules/growth/page-data';
import { campaignIntelligence } from '@/modules/growth/engine';
import type { CampaignClass } from '@/modules/growth/metrics';
import { PageHeader, Table, Td, Th } from '@/components/ui';
import { ClassBadge, Delta, Flash, Help, Money, MoneyNotice, Pct, Ratio, Section } from '@/components/growth/ui';
import { PeriodTabs } from '@/components/growth/period';

export const metadata = { title: 'Campaigns' };
const ORDER: CampaignClass[] = ['unprofitable', 'at_risk', 'needs_optimization', 'scaling_opportunity', 'healthy', 'insufficient_data'];

export default async function Campaigns({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const period = periodFrom(sp, staff.today);
  const intel = await read(staff, (tx) => campaignIntelligence(tx, staff.brand.id, period, staff.today));
  const ch = sp.channel;
  const rows = intel.filter((c) => !ch || c.c.channel === ch).sort((a, b) => ORDER.indexOf(a.cls) - ORDER.indexOf(b.cls) || b.ad.spend - a.ad.spend);
  return (
    <>
      <PageHeader title="Campaign intelligence" description={`${period.from} to ${period.to}. Orders are store orders matched to campaigns (UTM or platform IDs), de-duplicated, so they do not overlap between Meta and Google.`} actions={<PeriodTabs path="/marketing/campaigns" current={period.key} extra={ch ? `&channel=${ch}` : ''} />} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <nav className="mb-4 flex gap-2 text-xs font-semibold">{[['', 'All channels'], ['meta', 'Meta'], ['google_ads', 'Google Ads'], ['tiktok', 'TikTok']].map(([k, l]) => <a key={k} href={`/marketing/campaigns?p=${period.key}${k ? `&channel=${k}` : ''}`} className={`rounded-md border border-line px-2.5 py-1 ${(ch ?? '') === k ? 'bg-navy text-white' : ''}`}>{l}</a>)}</nav>
      <Section title={`${rows.length} campaigns`} description="Sorted by what needs attention first.">
        <Help>
          <p><b>CPA</b>: ad spend ÷ attributed store orders (excluding cancelled). <b>Break-even CPA</b>: the most you can pay per order before contribution after ads turns negative, from your real AOV, product cost, logistics, RTO and fees.</p>
          <p><b>Trends</b> compare the last 7 complete days with the 7 before, only when both weeks have at least 5 orders.</p>
        </Help>
        <Table><thead><tr><Th>Campaign</Th><Th>Status</Th><Th className="text-right">Spend</Th><Th className="text-right">Orders</Th><Th className="text-right">CPA</Th><Th className="text-right">Break-even</Th><Th className="text-right">CTR</Th><Th className="text-right">CPM</Th><Th className="text-right">Platform ROAS</Th><Th className="text-right">Delivered ROAS</Th><Th className="text-right">RTO</Th><Th className="text-right">Contribution after ads</Th><Th>7-day trend</Th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.c.id}>
              <Td><a className="font-semibold text-electric" href={`/marketing/campaigns/${c.c.id}`}>{c.c.name}</a><div className="text-[11px] text-muted">{c.c.channel === 'google_ads' ? `Google Ads${c.c.campaign_type ? ` · ${c.c.campaign_type}` : ''}` : 'Meta'} · {c.c.product_sku ?? 'no product'}{c.c.account_currency.trim() !== cur ? ` · ${c.c.account_currency} account` : ''}</div></Td>
              <Td><ClassBadge c={c.cls} /><div className="mt-1 max-w-56 text-[11px] text-muted">{c.reasons[0]}</div></Td>
              <Td className="text-right"><Money v={c.ad.spend} cur={cur} hide={hide} /></Td><Td className="text-right">{c.attributedOrders}</Td>
              <Td className="text-right"><Money v={c.cpa} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={c.beCpa} cur={cur} hide={hide} /></Td>
              <Td className="text-right"><Pct v={c.ratios.ctr} d={2} /></Td><Td className="text-right"><Money v={c.ratios.cpm} cur={cur} hide={hide} /></Td>
              <Td className="text-right"><Ratio v={c.ratios.roas} /></Td><Td className="text-right"><Ratio v={c.eff.deliveredRoas} /></Td><Td className="text-right"><Pct v={c.orders.rtoRate} d={0} /></Td>
              <Td className="text-right font-semibold"><Money v={c.eff.contributionAfterAds} cur={cur} hide={hide} signed /></Td>
              <Td className="whitespace-nowrap text-[11px]">CPA <Delta v={c.trends.cpa} good="down" /> CTR <Delta v={c.trends.ctr} /></Td>
            </tr>))}</tbody></Table>
      </Section>
    </>
  );
}

import { requireGrowth } from '@/modules/growth/context';
import { read, periodFrom } from '@/modules/growth/page-data';
import { commandCenter } from '@/modules/growth/engine';
import { costModel, expectedDeliveryRate, loadOrders } from '@/modules/growth/commerce';
import { addDaysIso, attributionOverlap, summarizeOrders } from '@/modules/growth/metrics';
import { Button, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Money, MoneyNotice, Pct, Section } from '@/components/growth/ui';
import { HBars } from '@/components/growth/charts';
import { PeriodTabs } from '@/components/growth/period';
import { importAttributionAction } from '../actions';

export const metadata = { title: 'Attribution' };
const CH: Record<string, string> = { meta: 'Meta ads', google_ads: 'Google Ads', tiktok: 'TikTok ads', email: 'Email', influencer: 'Influencers', affiliate: 'Affiliates', organic_search: 'Organic search', organic_social: 'Organic social', direct: 'Direct', referral: 'Referral', unknown: 'Not attributed' };

export default async function Attribution({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const period = periodFrom(sp, staff.today);
  const d = await read(staff, async (tx) => {
    const all = await loadOrders(tx, staff.brand.id, addDaysIso(period.from, -90), period.to);
    const rate = expectedDeliveryRate(all.filter((o) => o.day <= addDaysIso(staff.today, -14)));
    const cm = await costModel(tx, staff.brand.id);
    const os = all.filter((o) => o.day >= period.from);
    const by = [...new Set(os.map((o) => o.channel))].map((ch) => ({ ch, s: summarizeOrders(os.filter((o) => o.channel === ch), cm, rate) })).sort((a, b) => b.s.netRevenue - a.s.netRevenue);
    const cc = await commandCenter(tx, staff.brand.id, period, staff.today);
    return { by, cc, total: summarizeOrders(os, cm, rate) };
  });
  const p = d.cc.cur;
  const ov = attributionOverlap(p.orders, p.channels.map((c) => ({ source: c.channel, purchases: c.platformPurchases })));
  const unattributed = d.by.find((b) => b.ch === 'unknown');
  return (
    <>
      <PageHeader title="Attribution" description="Each store order belongs to exactly one channel (UTM, discount code or manual), so channel figures add up to the store total. Platform-claimed purchases are shown beside them for comparison only." actions={<PeriodTabs path="/marketing/attribution" current={period.key} />} />
      <Flash sp={sp} />
      {sp.imported && <Notice tone="ok">{sp.imported}</Notice>}
      <MoneyNotice show={hide} />
      {unattributed && unattributed.s.placedOrders / Math.max(1, d.total.placedOrders) > 0.3 && <Notice tone="warn">{Math.round((unattributed.s.placedOrders / d.total.placedOrders) * 100)}% of orders have no attribution. Import an orders export with UTM columns below; campaign CPA counts attributed orders only.</Notice>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Store orders by channel">
          <Table><thead><tr><Th>Channel</Th><Th className="text-right">Orders</Th><Th className="text-right">Net revenue</Th><Th className="text-right">Delivered</Th><Th className="text-right">RTO</Th><Th className="text-right">Contribution</Th></tr></thead>
            <tbody>{d.by.map((b) => <tr key={b.ch}><Td>{CH[b.ch] ?? b.ch}</Td><Td className="text-right">{b.s.placedOrders - b.s.cancelledOrders}</Td><Td className="text-right"><Money v={b.s.netRevenue} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={b.s.deliveredRevenue} cur={cur} hide={hide} /></Td><Td className="text-right"><Pct v={b.s.rtoRate} d={0} /></Td><Td className="text-right"><Money v={b.s.contribution} cur={cur} hide={hide} signed /></Td></tr>)}
              <tr className="font-bold"><Td>Total</Td><Td className="text-right">{d.total.placedOrders - d.total.cancelledOrders}</Td><Td className="text-right"><Money v={d.total.netRevenue} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={d.total.deliveredRevenue} cur={cur} hide={hide} /></Td><Td className="text-right"><Pct v={d.total.rtoRate} d={0} /></Td><Td className="text-right"><Money v={d.total.contribution} cur={cur} hide={hide} signed /></Td></tr></tbody></Table>
        </Section>
        <Section title="Platform claims vs store" description={`Platforms claimed ${Math.round(ov.claimed)} purchases; the store recorded ${ov.storeOrders} orders (all channels).`}>
          <div className="p-4"><HBars data={[...p.channels.map((c) => ({ label: `${CH[c.channel] ?? c.channel} (claimed)`, value: c.platformPurchases })), ...d.by.filter((b) => ['meta', 'google_ads', 'tiktok'].includes(b.ch)).map((b) => ({ label: `${CH[b.ch]} (store)`, value: b.s.placedOrders - b.s.cancelledOrders }))]} /></div>
          <Help><p>Platforms count view-through and click-through conversions in their own windows and each counts the same order. The store count is what happened. Use platform numbers to compare ads within a platform, and store/delivered numbers to decide budgets.</p></Help>
        </Section>
      </div>
      <Section title="Import order attribution" id="import" description="CSV with order_number, utm_source, utm_medium, utm_campaign (and optionally utm_content, discount_code). Shopify's order export with landing-page UTMs works after renaming the columns. Re-importing updates the same orders.">
        <form action={importAttributionAction} className="flex flex-wrap items-end gap-3 p-5"><input type="file" name="file" accept=".csv,text/csv" className="text-sm" /><Button disabled={!staff.caps.operate}>Import</Button></form>
      </Section>
    </>
  );
}

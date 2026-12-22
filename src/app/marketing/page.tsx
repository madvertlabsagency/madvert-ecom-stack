import { requireGrowth } from '@/modules/growth/context';
import { read, periodFrom } from '@/modules/growth/page-data';
import { campaignIntelligence, commandCenter, growthHealth } from '@/modules/growth/engine';
import { openAlerts } from '@/modules/growth/alerts';
import { attributionOverlap, pctChange } from '@/modules/growth/metrics';
import { Badge, LinkButton, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { ClassBadge, Delta, Flash, Help, KV, Money, MoneyNotice, Num, Pct, Ratio, Section, Source, Status, Tile } from '@/components/growth/ui';
import { SpendRevenueChart } from '@/components/growth/charts';
import { PeriodTabs } from '@/components/growth/period';

export const metadata = { title: 'Command Center' };

export default async function CommandCenter({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const period = periodFrom(sp, staff.today);
  const { cc, health, alerts, intel } = await read(staff, async (tx) => ({
    cc: await commandCenter(tx, staff.brand.id, period, staff.today), health: await growthHealth(tx, staff.brand.id, staff.today),
    alerts: await openAlerts(tx, staff.brand.id), intel: await campaignIntelligence(tx, staff.brand.id, period, staff.today),
  }));
  const p = cc.cur, l7 = cc.compare.last7, p7 = cc.compare.prev7;
  const ch = (a: number | null, b: number | null) => pctChange(a, b);
  const ov = attributionOverlap(p.orders, p.channels.map((c) => ({ source: c.channel, purchases: c.platformPurchases })));
  const noAds = !cc.sync.length;
  return (
    <>
      <PageHeader title="Marketing Command Center" description={`${staff.brand.name} · ${period.from} to ${period.to} · figures in ${cur}. Arrows compare the last 7 complete days with the 7 days before.`}
        actions={<><PeriodTabs path="/marketing" current={period.key} /><LinkButton href="/marketing/intelligence" size="sm" variant="accent">Ask Madvert Intelligence</LinkButton></>} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      {noAds && <Notice tone="warn">No advertising account yet. <a className="font-semibold underline" href="/marketing/integrations">Connect Meta or import a CSV</a> to see spend and campaign results. Store figures below come from your orders.</Notice>}
      {p.costMissingOrders > 0 && <Notice tone="warn">{p.costMissingOrders} orders have no product cost in Madvert Profit, so profit figures are provisional. <a className="underline" href="/profit/products">Add costs</a>.</Notice>}
      {p.expectedShare > 0.05 && <Notice tone="info">{Math.round(p.expectedShare * 100)}% of contribution comes from orders still in transit, valued at the expected delivery rate ({Math.round(cc.expectedDeliveryRate * 100)}%). It becomes final as couriers deliver or return them.</Notice>}

      <div className="mb-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Tile label="Ad spend" value={<Money v={p.adSpend} cur={cur} hide={hide} />} delta={<Delta v={ch(l7.adSpend, p7.adSpend)} good="down" />} hint="Platforms" />
        <Tile label="Net revenue" value={<Money v={p.netRevenue} cur={cur} hide={hide} />} delta={<Delta v={ch(l7.netRevenue, p7.netRevenue)} />} hint="Store" />
        <Tile label="Delivered revenue" value={<Money v={p.deliveredRevenue} cur={cur} hide={hide} />} delta={<Delta v={ch(l7.deliveredRevenue, p7.deliveredRevenue)} />} hint="Couriers" />
        <Tile label="Contribution after marketing" value={<Money v={p.contributionAfterMarketing} cur={cur} hide={hide} signed />} delta={<Delta v={ch(l7.contributionAfterMarketing, p7.contributionAfterMarketing)} />} tone={p.contributionAfterMarketing < 0 ? 'bad' : undefined} />
        <Tile label={`Operating profit${p.opexEstimated ? ' (est. opex)' : ''}`} value={<Money v={p.operatingProfit} cur={cur} hide={hide} signed />} delta={<Delta v={ch(l7.operatingProfit, p7.operatingProfit)} />} tone={p.operatingProfit < 0 ? 'bad' : undefined} href="/profit" />
        <Tile label="Growth health" value={health.score === null ? <span className="text-sm">Not enough data</span> : <>{health.score}<span className="text-sm text-muted">/100</span></>} hint={health.status.replace(/_/g, ' ')} href="#health" tone={health.status === 'critical' ? 'bad' : health.status === 'needs_attention' ? 'warn' : 'ok'} />
        <Tile label="MER" value={<Ratio v={p.mer} />} delta={<Delta v={ch(l7.mer, p7.mer)} />} hint="Net revenue ÷ ad spend" />
        <Tile label="Delivered ROAS" value={<Ratio v={p.deliveredRoas} />} delta={<Delta v={ch(l7.deliveredRoas, p7.deliveredRoas)} />} hint={cc.breakEven?.beRoas ? `Break-even ${cc.breakEven.beRoas.toFixed(2)}` : undefined} tone={cc.breakEven?.beRoas && p.deliveredRoas !== null && p.deliveredRoas < cc.breakEven.beRoas ? 'warn' : undefined} />
        <Tile label="Meta ROAS" value={<Ratio v={p.metaRoas} />} delta={<Delta v={ch(l7.metaRoas, p7.metaRoas)} />} hint="Platform-reported" />
        <Tile label="Orders" value={<Num v={p.orders} />} delta={<Delta v={ch(l7.orders, p7.orders)} />} hint={`${p.deliveredOrders} delivered`} />
        <Tile label="Cost per order" value={<Money v={p.cpo} cur={cur} hide={hide} />} delta={<Delta v={ch(l7.cpo, p7.cpo)} good="down" />} hint={cc.breakEven?.beCpa ? `Break-even ${Math.round(cc.breakEven.beCpa / 100).toLocaleString('en-US')}` : undefined} />
        <Tile label="RTO rate" value={<Pct v={p.rtoRate} />} delta={<Delta v={ch(l7.rtoRate, p7.rtoRate)} good="down" />} hint="Of resolved shipments" tone={(p.rtoRate ?? 0) > 0.25 ? 'warn' : undefined} />
        <Tile label="New customers" value={<Num v={p.newCustomers} />} delta={<Delta v={ch(l7.newCustomers, p7.newCustomers)} />} />
        <Tile label="CAC (new customer)" value={<Money v={p.cac} cur={cur} hide={hide} />} delta={<Delta v={ch(l7.cac, p7.cac)} good="down" />} />
        <Tile label="Average order value" value={<Money v={p.aov} cur={cur} hide={hide} />} delta={<Delta v={ch(l7.aov, p7.aov)} />} />
        <Tile label="Conversion rate" value={<Pct v={p.conversionRate} d={2} />} hint="Store sessions → orders" href="/marketing/funnel" />
        <Tile label="Repeat customer rate" value={<Pct v={p.repeatRate} />} delta={<Delta v={ch(l7.repeatRate, p7.repeatRate)} />} />
        <Tile label="Ad spend % of revenue" value={<Pct v={p.adSpendPct} />} delta={<Delta v={ch(l7.adSpendPct, p7.adSpendPct)} good="down" />} />
      </div>
      <p className="mb-6 text-xs text-muted">Today so far: <Money v={cc.compare.today.netRevenue} cur={cur} hide={hide} /> revenue, {cc.compare.today.orders} orders · Yesterday: <Money v={cc.compare.yesterday.netRevenue} cur={cur} hide={hide} />, {cc.compare.yesterday.orders} orders · Month to date: <Money v={cc.compare.mtd.netRevenue} cur={cur} hide={hide} /> (<Delta v={ch(cc.compare.mtd.netRevenue, cc.compare.pmtd.netRevenue)} /> vs the same days last month)</p>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Section title="Spend and revenue by day" description="Net revenue counts every non-cancelled order on its order date; delivered revenue only orders delivered so far, so recent days look lower until couriers deliver.">
            <div className="p-4">{hide ? <p className="py-8 text-center text-xs text-muted">Hidden for your role.</p> : <SpendRevenueChart data={cc.series} cur={cur} />}</div>
          </Section>
        </div>
        <Section title="Alerts" description="Highest severity first." action={<LinkButton href="/marketing/alerts" size="sm" variant="outline">All {alerts.length}</LinkButton>}>
          <ul className="divide-y divide-line">{alerts.slice(0, 7).map((a) => (
            <li key={a.id} className="px-5 py-3 text-sm"><Status s={a.severity} /> <a href={a.href ?? '/marketing/alerts'} className="font-semibold hover:text-electric">{a.title}</a><p className="mt-0.5 text-xs text-muted">{a.recommendation}</p></li>
          ))}{alerts.length === 0 && <li className="px-5 py-8 text-center text-xs text-muted">No open alerts.</li>}</ul>
        </Section>
      </div>

      <Section title="Four ways to read return on ad spend" description="Only the last two are used for decisions. Platform figures overlap: two platforms can claim the same order.">
        <Help>
          <p><b>Platform ROAS</b>: purchase value the ad platform attributes to itself ÷ spend. Overlaps with other platforms and includes orders that later get cancelled or returned.</p>
          <p><b>MER</b>: all store net revenue ÷ all ad spend. Simple and honest for the business as a whole.</p>
          <p><b>Delivered ROAS</b>: revenue of orders actually delivered ÷ spend. Pakistan COD: undelivered orders earn nothing and cost courier fees.</p>
          <p><b>Contribution after marketing</b>: revenue − product cost − packaging − courier − RTO − fees − ad spend incl. tax − other marketing (from Madvert Profit).</p>
        </Help>
        <div className="grid gap-x-8 p-5 md:grid-cols-2">
          <div>
            <KV k={<>Platform-reported revenue <Source>Meta + Google</Source></>} v={<Money v={p.platformRevenue} cur={cur} hide={hide} />} />
            <KV k={<>Platform-claimed purchases <Source>overlapping</Source></>} v={<>{Math.round(ov.claimed)} vs {ov.storeOrders} store orders {ov.ratio !== null && <Badge tone={ov.ratio > 1.3 ? 'warn' : 'neutral'}>{ov.ratio.toFixed(2)}x</Badge>}</>} />
            <KV k={<>Net revenue <Source>Store</Source></>} v={<Money v={p.netRevenue} cur={cur} hide={hide} />} />
            <KV k={<>Delivered revenue <Source>Courier</Source></>} v={<Money v={p.deliveredRevenue} cur={cur} hide={hide} />} />
            <KV k={<>Cash collected <Source>COD + prepaid</Source></>} v={<Money v={p.collectedCash} cur={cur} hide={hide} />} />
          </div>
          <div>
            <KV k="Ad spend incl. advertising tax" v={<Money v={p.adSpendWithTax} cur={cur} hide={hide} />} />
            <KV k={<>Other marketing <Source>Profit</Source></>} v={<Money v={p.otherMarketing} cur={cur} hide={hide} />} />
            <KV k="Contribution before marketing" v={<Money v={p.grossProfit} cur={cur} hide={hide} signed />} />
            <KV k="Contribution after marketing" v={<Money v={p.contributionAfterMarketing} cur={cur} hide={hide} signed />} />
            <KV k={`Operating profit${p.opexEstimated ? ' (opex from settings: no expenses in Profit yet)' : ' (opex from Profit)'}`} v={<Money v={p.operatingProfit} cur={cur} hide={hide} signed />} />
          </div>
        </div>
        {p.profitConnected && <p className="px-5 pb-4 text-[11px] text-muted">Ad platform invoices booked in Madvert Profit for this period: <Money v={p.adInvoicesBooked} cur={cur} hide={hide} />. Platform spend above is used instead, so ad costs are never counted twice.</p>}
      </Section>

      <Section title="Campaigns" description="Classified from contribution after ads, break-even CPA, trends and stock. Insufficient data means there is not enough spend, orders or days to judge." action={<LinkButton href="/marketing/campaigns" size="sm" variant="outline">Campaign intelligence</LinkButton>}>
        <Table><thead><tr><Th>Campaign</Th><Th>Status</Th><Th className="text-right">Spend</Th><Th className="text-right">Orders</Th><Th className="text-right">CPA</Th><Th className="text-right">Break-even CPA</Th><Th className="text-right">Platform ROAS</Th><Th className="text-right">Delivered ROAS</Th><Th className="text-right">Contribution after ads</Th></tr></thead>
          <tbody>{intel.filter((c) => c.ad.spend > 0 || c.attributedOrders > 0).sort((a, b) => b.ad.spend - a.ad.spend).map((c) => (
            <tr key={c.c.id}><Td><a className="font-semibold text-electric" href={`/marketing/campaigns/${c.c.id}`}>{c.c.name}</a><div className="text-[11px] text-muted">{c.c.channel === 'google_ads' ? 'Google Ads' : c.c.channel === 'meta' ? 'Meta' : c.c.channel} · {c.c.account_name}</div></Td>
              <Td><ClassBadge c={c.cls} /></Td><Td className="text-right"><Money v={c.ad.spend} cur={cur} hide={hide} /></Td><Td className="text-right">{c.attributedOrders}</Td>
              <Td className="text-right"><Money v={c.cpa} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={c.beCpa} cur={cur} hide={hide} /></Td><Td className="text-right"><Ratio v={c.ratios.roas} /></Td><Td className="text-right"><Ratio v={c.eff.deliveredRoas} /></Td>
              <Td className="text-right font-semibold"><Money v={c.eff.contributionAfterAds} cur={cur} hide={hide} signed /></Td></tr>
          ))}</tbody></Table>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Spend by channel" description="Platform-reported value overlaps between channels.">
          <Table><thead><tr><Th>Channel</Th><Th className="text-right">Spend</Th><Th className="text-right">Platform value</Th><Th className="text-right">Platform purchases</Th></tr></thead>
            <tbody>{p.channels.map((c) => <tr key={c.channel}><Td>{c.channel === 'google_ads' ? 'Google Ads' : c.channel === 'meta' ? 'Meta' : c.channel}</Td><Td className="text-right"><Money v={c.spend} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={c.platformValue} cur={cur} hide={hide} /></Td><Td className="text-right">{Math.round(c.platformPurchases)}</Td></tr>)}</tbody></Table>
        </Section>
        <Section title="Data freshness" description="Every figure is only as fresh as its source.">
          <Table><tbody>
            {cc.sync.map((a) => <tr key={a.name}><Td>{a.name}<div className="text-[11px] text-muted">{a.provider}</div></Td><Td><Status s={a.status} /></Td><Td className="text-xs text-muted">{a.last_synced_at ? new Date(a.last_synced_at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'Never synced'}{a.last_error && <div className="text-red-600">{a.last_error}</div>}</Td></tr>)}
            {cc.funnelSync.map((f) => <tr key={f.source}><Td>Funnel ({f.source})</Td><Td><Status s={String(f.source).startsWith('demo') ? 'demo' : 'connected'} /></Td><Td className="text-xs text-muted">{f.at ? new Date(f.at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : ''}</Td></tr>)}
            <tr><Td>Orders, deliveries, RTO, COD</Td><Td><Badge tone="ok">Madvert Track</Badge></Td><Td className="text-xs text-muted">Live</Td></tr>
            <tr><Td>Product costs, expenses, cash</Td><Td><Badge tone={p.profitConnected ? 'ok' : 'warn'}>{p.profitConnected ? 'Madvert Profit' : 'Profit not set up'}</Badge></Td><Td className="text-xs text-muted">Live</Td></tr>
          </tbody></Table>
        </Section>
      </div>

      <Section id="health" title={health.score === null ? 'Growth health: not enough data yet' : `Growth health: ${health.score}/100`} description="Weighted from the components below (weights in Settings). A component without data is left out rather than guessed.">
        <Table><thead><tr><Th>Component</Th><Th className="text-right">Score</Th><Th className="text-right">Weight</Th><Th>Why</Th></tr></thead>
          <tbody>{health.components.map((c) => <tr key={c.key}><Td>{c.label}</Td><Td className="text-right font-semibold">{c.score === null ? <span className="text-muted">no data</span> : Math.round(c.score)}</Td><Td className="text-right text-muted">{c.weight}</Td><Td className="text-xs text-muted">{c.detail}</Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

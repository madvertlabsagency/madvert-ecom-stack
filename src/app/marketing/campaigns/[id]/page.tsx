import { notFound } from 'next/navigation';
import { requireGrowth } from '@/modules/growth/context';
import { read, periodFrom } from '@/modules/growth/page-data';
import { campaignIntelligence, creativeList } from '@/modules/growth/engine';
import { Button, Input, Label, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { ClassBadge, Delta, Flash, KV, Money, MoneyNotice, Num, Pct, Ratio, Section, Status } from '@/components/growth/ui';
import { SpendRevenueChart } from '@/components/growth/charts';
import { PeriodTabs } from '@/components/growth/period';
import { linkAdAction, proposeAction } from '../../actions';

export const metadata = { title: 'Campaign' };

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const period = periodFrom(sp, staff.today);
  const data = await read(staff, async (tx) => {
    const intel = (await campaignIntelligence(tx, staff.brand.id, period, staff.today)).find((x) => x.c.id === id);
    if (!intel) return null;
    const days = await tx`select i.day::text, i.spend_brand_minor::bigint as spend, i.purchase_value_brand_minor::bigint as value from growth.insights_daily i where i.level = 'campaign' and i.entity_id = ${id} and i.day between ${period.from} and ${period.to} order by 1`;
    const ads = await tx`select a.id, a.name, a.status, a.creative_id, c.code, c.name as creative_name, c.approval_status, sum(i.spend_brand_minor)::bigint as spend, sum(i.impressions)::bigint as imp, sum(i.link_clicks)::bigint as clicks, sum(i.purchases)::float8 as purchases
      from growth.ads a left join growth.creatives c on c.id = a.creative_id left join growth.insights_daily i on i.entity_id = a.id and i.level = 'ad' and i.day between ${period.from} and ${period.to}
      where a.campaign_id = ${id} group by a.id, c.id order by spend desc nulls last`;
    const proposals = await tx`select id, kind, status, reason, daily_exposure_change_minor::bigint as x, created_at from growth.change_proposals where campaign_id = ${id} order by created_at desc limit 10`;
    return { intel, days, ads, proposals, creatives: await creativeList(tx, staff.brand.id) };
  });
  if (!data) notFound();
  const { intel: c, ads } = data;
  const series = data.days.map((d) => ({ day: d.day as string, spend: Number(d.spend), revenue: Number(d.value), delivered: 0 }));
  const acur = c.c.account_currency.trim();
  return (
    <>
      <PageHeader title={c.c.name} description={`${c.c.channel === 'google_ads' ? 'Google Ads' : 'Meta'} · ${c.c.account_name} · ${c.c.objective ?? 'objective not set'} · product ${c.c.product_sku ?? 'not set'} · ${period.from} to ${period.to}`} actions={<PeriodTabs path={`/marketing/campaigns/${id}`} current={period.key} />} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <div className="mb-6 flex flex-wrap items-center gap-3"><ClassBadge c={c.cls} /><span className="text-sm text-muted">{c.reasons.join(' ')}</span></div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Section title="Results">
          <div className="px-5 py-3">
            <KV k="Spend" v={<Money v={c.ad.spend} cur={cur} hide={hide} />} />
            <KV k="Attributed store orders" v={<Num v={c.attributedOrders} />} />
            <KV k="Platform-claimed purchases" v={<Num v={c.ad.purchases} />} />
            <KV k="CPA (store orders)" v={<Money v={c.cpa} cur={cur} hide={hide} />} />
            <KV k="Cost per delivered order" v={<Money v={c.cpaDelivered} cur={cur} hide={hide} />} />
            <KV k="Break-even CPA" v={<Money v={c.beCpa} cur={cur} hide={hide} />} />
            <KV k="Break-even ROAS" v={<Ratio v={c.beRoas} />} />
            <KV k="Platform ROAS" v={<Ratio v={c.ratios.roas} />} />
            <KV k="Delivered ROAS" v={<Ratio v={c.eff.deliveredRoas} />} />
            <KV k="Contribution after ads" v={<Money v={c.eff.contributionAfterAds} cur={cur} hide={hide} signed />} />
          </div>
        </Section>
        <Section title="Delivery and engagement">
          <div className="px-5 py-3">
            <KV k="Impressions" v={<Num v={c.ad.impressions} />} />
            <KV k="CPM" v={<Money v={c.ratios.cpm} cur={cur} hide={hide} />} />
            <KV k="Link CTR" v={<Pct v={c.ratios.ctr} d={2} />} />
            <KV k="CPC" v={<Money v={c.ratios.cpc} cur={cur} hide={hide} />} />
            <KV k="Frequency (approx.)" v={<Ratio v={c.ratios.frequency} />} />
            <KV k="Hook rate (25% view)" v={<Pct v={c.ratios.hookRate} />} />
            <KV k="Delivered / RTO / in transit" v={`${c.orders.deliveredOrders} / ${c.orders.rtoOrders} / ${c.orders.inTransitOrders}`} />
            <KV k="RTO rate" v={<Pct v={c.orders.rtoRate} />} />
            <KV k="7-day trends" v={<span className="text-xs">CPA <Delta v={c.trends.cpa} good="down" /> CTR <Delta v={c.trends.ctr} /> CPM <Delta v={c.trends.cpm} good="down" /></span>} />
          </div>
        </Section>
        <Section title="Stock for this product" description="From Madvert Supply.">
          <div className="px-5 py-3">{c.stock ? <>
            <KV k="Status" v={<Status s={c.stock.status} />} />
            <KV k="Days of cover" v={c.stock.cover === null ? '—' : Math.floor(c.stock.cover)} />
            <KV k="Next arrival" v={c.stock.nextArrival ?? 'None scheduled'} />
            <KV k="Lead time" v={c.stock.leadDays === null ? '—' : `${c.stock.leadDays} days`} />
            <a className="mt-3 inline-block text-xs font-semibold text-electric" href={`/marketing/simulator?sku=${c.c.product_sku}`}>Check scaling readiness →</a>
          </> : <p className="text-xs text-muted">No product linked or Supply not set up.</p>}</div>
        </Section>
      </div>

      <Section title="Recommendations" description="From deterministic rules with the evidence. Nothing is changed in the ad account: create a proposal and a person approves it.">
        <ul className="divide-y divide-line">{c.recommendations.map((r, i) => (
          <li key={i} className="px-5 py-3 text-sm"><Status s={r.priority === 'high' ? 'critical' : r.priority === 'medium' ? 'warning' : 'info'} /> <b>{r.action}</b><p className="text-xs text-muted">{r.why}</p>
            <ul className="mt-1 list-disc pl-5 text-xs text-muted">{r.evidence.map((e, j) => <li key={j}>{e}</li>)}</ul></li>
        ))}{c.recommendations.length === 0 && <li className="px-5 py-6 text-center text-xs text-muted">No recommendation: keep monitoring.</li>}</ul>
      </Section>

      <Section title="Spend and platform value by day"><div className="p-4">{hide ? <p className="text-xs text-muted">Hidden for your role.</p> : <SpendRevenueChart data={series} cur={cur} />}</div></Section>

      <Section title="Ads" description="Link each ad to its creative in the library so creative intelligence can learn from it.">
        <Table><thead><tr><Th>Ad</Th><Th>Creative</Th><Th className="text-right">Spend</Th><Th className="text-right">Impressions</Th><Th className="text-right">CTR</Th><Th className="text-right">Platform purchases</Th><Th>Link creative</Th></tr></thead>
          <tbody>{ads.map((a) => (
            <tr key={a.id}><Td>{a.name}<div className="text-[11px] text-muted">{a.status ?? ''}</div></Td>
              <Td>{a.creative_id ? <a className="text-electric" href={`/marketing/creatives/${a.creative_id}`}>{a.code}</a> : <span className="text-muted">Not linked</span>} {a.approval_status && a.approval_status !== 'approved' && <Status s={a.approval_status} />}</Td>
              <Td className="text-right"><Money v={a.spend === null ? null : Number(a.spend)} cur={cur} hide={hide} /></Td><Td className="text-right"><Num v={Number(a.imp ?? 0)} /></Td>
              <Td className="text-right"><Pct v={Number(a.imp) ? Number(a.clicks) / Number(a.imp) : null} d={2} /></Td><Td className="text-right"><Num v={a.purchases} /></Td>
              <Td><form action={linkAdAction} className="flex gap-1"><input type="hidden" name="adId" value={a.id} /><input type="hidden" name="campaignId" value={id} />
                <Select name="creativeId" defaultValue={a.creative_id ?? ''} className="h-8 w-40 text-xs"><option value="">Not linked</option>{data.creatives.map((x) => <option key={x.id} value={x.id}>{x.code} {x.name.slice(0, 30)}</option>)}</Select><Button size="sm" variant="outline" disabled={!staff.caps.operate}>Save</Button></form></Td></tr>
          ))}{ads.length === 0 && <tr><Td colSpan={7} className="text-center text-muted">No ad-level data for this campaign.</Td></tr>}</tbody></Table>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Propose a change" description={`Current daily budget: ${c.c.daily_budget_minor === null ? 'not set' : `${acur} ${(c.c.daily_budget_minor / 100).toLocaleString('en-US')}`}. Amounts in the account currency (${acur}).`}>
          <form action={proposeAction} className="grid gap-3 p-5">
            <input type="hidden" name="campaignId" value={id} /><input type="hidden" name="back" value={`/marketing/campaigns/${id}`} />
            <Label>Change<Select name="kind"><option value="budget_change">Change daily budget</option><option value="pause">Pause campaign</option><option value="duplicate">Duplicate into a new test</option><option value="creative_replacement">Replace a fatigued creative</option></Select></Label>
            <Label>Proposed daily budget ({acur})<Input name="budget" inputMode="decimal" placeholder="e.g. 4500" /></Label>
            <Label>Reason (evidence)<Textarea name="reason" required defaultValue={c.recommendations[0] ? `${c.recommendations[0].action}: ${c.recommendations[0].why}` : ''} /></Label>
            <Button disabled={!staff.caps.operate}>Create proposal</Button>
          </form>
        </Section>
        <Section title="Proposals for this campaign">
          <Table><tbody>{data.proposals.map((p) => <tr key={p.id}><Td>{String(p.kind).replace(/_/g, ' ')}<div className="text-[11px] text-muted">{p.reason}</div></Td><Td><Status s={p.status} /></Td><Td className="text-right text-xs"><Money v={Number(p.x)} cur={acur} hide={hide} signed />/day</Td></tr>)}
            {data.proposals.length === 0 && <tr><Td className="text-muted">None yet.</Td></tr>}</tbody></Table>
        </Section>
      </div>
    </>
  );
}

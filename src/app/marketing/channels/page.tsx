import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { addDaysIso, safeDiv } from '@/modules/growth/metrics';
import { Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Money, MoneyNotice, Pct, Section } from '@/components/growth/ui';

export const metadata = { title: 'Email, SEO & influencers' };
export default async function Channels({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const t = staff.today;
  const d = await read(staff, async (tx) => ({
    email: await tx`select kind, name, flow_type, provider, period_start::text, period_end::text, sent, delivered, clicks, conversions, attributed_revenue_minor::bigint as rev, unsubscribes, cost_minor::bigint as cost from growth.email_stats where brand_id = ${staff.brand.id} order by kind desc, rev desc`,
    seoTotal: await tx`select sum(clicks) filter (where day > ${addDaysIso(t, -30)})::float8 as c30, sum(clicks) filter (where day <= ${addDaysIso(t, -30)} and day > ${addDaysIso(t, -60)})::float8 as c60,
        sum(impressions) filter (where day > ${addDaysIso(t, -30)})::float8 as i30 from growth.seo_daily where brand_id = ${staff.brand.id} and query = '' and page = ''`,
    queries: await tx`select query, page, sum(clicks)::float8 as clicks, sum(impressions)::float8 as imp, avg(position)::float8 as pos from growth.seo_daily where brand_id = ${staff.brand.id} and query <> '' and day > ${addDaysIso(t, -30)} group by 1, 2 order by imp desc limit 20`,
    deals: await tx`select d.*, d.start_on::text as start_on, d.end_on::text as end_on, (select count(*) from growth.demo_orders o where o.brand_id = d.brand_id and o.channel = 'influencer' and o.status <> 'cancelled' and o.product_sku = d.product_sku and o.day between coalesce(d.start_on, '2000-01-01') and coalesce(d.end_on, ${t}::date))::int as demo_orders,
        (select count(*) from growth.order_attribution a where a.brand_id = d.brand_id and a.discount_code is not null and upper(a.discount_code) = upper(d.discount_code))::int as code_orders
      from growth.influencer_deals d where d.brand_id = ${staff.brand.id} order by d.start_on desc nulls last`,
  }));
  const s = d.seoTotal[0];
  return (
    <>
      <PageHeader title="Email, SEO & influencers" description="Channels beyond paid ads. Each figure says where it comes from; email-attributed revenue is the email tool's own attribution and overlaps with other channels." />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <Section title="Email & retention" description="Flows and campaigns. Revenue per recipient and conversion rate are computed from the provider's numbers.">
        {d.email.length === 0 && <Notice tone="warn">No email data. Email provider sync is not built yet: tell us which provider you use (Shopify Messaging, Klaviyo, Omnisend…) and share an API key; see Integrations.</Notice>}
        <Table><thead><tr><Th>Flow / campaign</Th><Th className="text-right">Delivered</Th><Th className="text-right">Click rate</Th><Th className="text-right">Conversions</Th><Th className="text-right">Revenue (provider)</Th><Th className="text-right">Revenue / recipient</Th><Th className="text-right">Unsubscribe</Th></tr></thead>
          <tbody>{d.email.map((e, i) => <tr key={i}><Td>{e.name}<div className="text-[11px] text-muted">{e.kind}{e.flow_type ? ` · ${e.flow_type}` : ''} · {e.provider} · {e.period_start} → {e.period_end}</div></Td><Td className="text-right">{Number(e.delivered).toLocaleString()}</Td>
            <Td className="text-right"><Pct v={safeDiv(Number(e.clicks), Number(e.delivered))} /></Td><Td className="text-right">{e.conversions}</Td><Td className="text-right"><Money v={Number(e.rev)} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={Number(e.delivered) ? Number(e.rev) / Number(e.delivered) : null} cur={cur} hide={hide} /></Td><Td className="text-right"><Pct v={safeDiv(Number(e.unsubscribes), Number(e.delivered))} d={2} /></Td></tr>)}</tbody></Table>
        <Help><p>Missing flows worth building for a wellness brand: welcome, abandoned checkout, post-purchase education (how to use, as on the label), replenishment timed to the pack size, win-back. No health claims in emails either.</p></Help>
      </Section>
      <Section title="Organic search (Search Console)" description={s?.c30 ? `Last 30 days: ${Math.round(s.c30).toLocaleString()} clicks from ${Math.round(s.i30).toLocaleString()} impressions (${s.c60 ? `${Math.round((s.c30 / s.c60 - 1) * 100)}% vs the 30 days before` : 'no prior period'}).` : 'No Search Console data yet.'}>
        <Table><thead><tr><Th>Query</Th><Th>Page</Th><Th className="text-right">Clicks</Th><Th className="text-right">Impressions</Th><Th className="text-right">CTR</Th><Th className="text-right">Avg. position</Th><Th>Opportunity</Th></tr></thead>
          <tbody>{d.queries.map((q, i) => <tr key={i}><Td>{q.query}</Td><Td className="text-xs text-muted">{q.page}</Td><Td className="text-right">{Math.round(q.clicks)}</Td><Td className="text-right">{Math.round(q.imp).toLocaleString()}</Td><Td className="text-right"><Pct v={safeDiv(q.clicks, q.imp)} /></Td><Td className="text-right">{q.pos?.toFixed(1)}</Td>
            <Td className="text-xs">{q.pos > 4 && q.pos <= 15 && q.imp > 500 ? 'Page 1–2 with demand: improve the page' : safeDiv(q.clicks, q.imp)! < 0.02 && q.pos <= 5 ? 'Low CTR for its position: rewrite title/description' : ''}</Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Influencers & creators" description="Total cost = fee + gifted product cost + shipping (+ commission). Orders come from the creator's discount code in order attribution.">
        <Table><thead><tr><Th>Creator</Th><Th>Deal</Th><Th>Code</Th><Th className="text-right">Total cost</Th><Th className="text-right">Orders</Th><Th className="text-right">Cost per order</Th><Th>Rights</Th></tr></thead>
          <tbody>{d.deals.map((x) => { const cost = Number(x.fee_minor) + Number(x.gifted_cost_minor) + Number(x.shipping_minor); const orders = staff.settings.is_demo ? x.demo_orders : x.code_orders; return (
            <tr key={x.id}><Td>{x.creator}<div className="text-[11px] text-muted">{x.platform} · {x.content_format} · {x.product_sku}</div></Td><Td className="text-xs">{x.deal_type}<div className="text-muted">{x.start_on ?? ''} → {x.end_on ?? ''}</div></Td><Td className="font-mono text-xs">{x.discount_code ?? '—'}</Td>
              <Td className="text-right"><Money v={cost} cur={cur} hide={hide} />{x.commission_bp > 0 && <div className="text-[11px] text-muted">+{x.commission_bp / 100}% commission</div>}</Td><Td className="text-right">{orders}</Td><Td className="text-right"><Money v={orders ? Math.round(cost / orders) : null} cur={cur} hide={hide} /></Td><Td className="text-xs">{x.usage_rights ?? <span className="text-amber-700">not recorded</span>}</Td></tr>); })}</tbody></Table>
        {staff.settings.is_demo && <p className="px-5 py-3 text-[11px] text-muted">Demo: orders are demo influencer-channel orders for the creator&apos;s product during the deal.</p>}
      </Section>
    </>
  );
}

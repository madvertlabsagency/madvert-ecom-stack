import { requireGrowth } from '@/modules/growth/context';
import { read, periodFrom } from '@/modules/growth/page-data';
import { funnelSteps, safeDiv } from '@/modules/growth/metrics';
import { Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Help, Money, MoneyNotice, Pct, Section, Status } from '@/components/growth/ui';
import { FunnelBars } from '@/components/growth/charts';
import { PeriodTabs } from '@/components/growth/period';

export const metadata = { title: 'Funnel' };
export default async function Funnel({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const period = periodFrom(sp, staff.today);
  const d = await read(staff, async (tx) => ({
    rows: await tx`select source, dimension, value, sum(sessions)::float8 as sessions, sum(product_views)::float8 as pv, sum(add_to_cart)::float8 as atc, sum(begin_checkout)::float8 as bc, sum(purchases)::float8 as p, sum(revenue_minor)::float8 as rev
      from growth.funnel_daily where brand_id = ${staff.brand.id} and day between ${period.from} and ${period.to} group by 1, 2, 3 order by 1, 2, sessions desc`,
    speed: await tx`select distinct on (url, strategy) url, strategy, performance_score, lcp_ms, cls::float8 as cls, inp_ms, source, measured_at from growth.page_speed where brand_id = ${staff.brand.id} order by url, strategy, measured_at desc`,
  }));
  const shop = d.rows.filter((r) => r.source === 'shopify' || r.source === 'demo_shopify');
  const ga = d.rows.filter((r) => r.source === 'ga4' || r.source === 'demo_ga4');
  const all = shop.find((r) => r.dimension === 'all');
  const gaAll = ga.find((r) => r.dimension === 'all');
  const steps = all ? funnelSteps({ sessions: all.sessions, productViews: all.pv, addToCart: all.atc, beginCheckout: all.bc, purchases: all.p }) : [];
  const worst = steps.filter((s) => s.dropOff !== null).sort((a, b) => (b.dropOff ?? 0) - (a.dropOff ?? 0))[0];
  return (
    <>
      <PageHeader title="Website funnel" description="Store sessions to purchases. Shopify and GA4 are shown separately and never merged: GA4 usually records fewer purchases (consent banners, ad blockers)." actions={<PeriodTabs path="/marketing/funnel" current={period.key} />} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      {!all && <Notice tone="warn">No funnel data. Connect Shopify analytics or GA4 (see <a className="underline" href="/marketing/integrations">Integrations</a>); until then conversion figures are not available.</Notice>}
      {all && <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3"><Section title="Funnel (store)" description={worst ? `Biggest drop: ${worst.label.toLowerCase()} (${Math.round((worst.dropOff ?? 0) * 100)}% lost from the step before).` : undefined}>
          <div className="p-4"><FunnelBars steps={steps.map((s) => ({ label: s.label, value: s.count }))} /></div>
          <Table><thead><tr><Th>Step</Th><Th className="text-right">Count</Th><Th className="text-right">From previous</Th><Th className="text-right">From sessions</Th></tr></thead>
            <tbody>{steps.map((s) => <tr key={s.label}><Td>{s.label}</Td><Td className="text-right">{Math.round(s.count).toLocaleString()}</Td><Td className="text-right"><Pct v={s.fromPrev} /></Td><Td className="text-right"><Pct v={s.fromTop} d={2} /></Td></tr>)}</tbody></Table>
        </Section></div>
        <div className="lg:col-span-2"><Section title="Store vs GA4">
          <Table><thead><tr><Th /><Th className="text-right">Store</Th><Th className="text-right">GA4</Th></tr></thead><tbody>
            <tr><Td>Sessions</Td><Td className="text-right">{Math.round(all.sessions).toLocaleString()}</Td><Td className="text-right">{gaAll ? Math.round(gaAll.sessions).toLocaleString() : '—'}</Td></tr>
            <tr><Td>Purchases</Td><Td className="text-right">{Math.round(all.p).toLocaleString()}</Td><Td className="text-right">{gaAll ? Math.round(gaAll.p).toLocaleString() : '—'}</Td></tr>
            <tr><Td>Conversion rate</Td><Td className="text-right"><Pct v={safeDiv(all.p, all.sessions)} d={2} /></Td><Td className="text-right"><Pct v={gaAll ? safeDiv(gaAll.p, gaAll.sessions) : null} d={2} /></Td></tr>
            <tr><Td>Revenue</Td><Td className="text-right"><Money v={all.rev} cur={cur} hide={hide} /></Td><Td className="text-right"><Money v={gaAll?.rev ?? null} cur={cur} hide={hide} /></Td></tr>
          </tbody></Table>
          {gaAll && <p className="px-5 py-3 text-xs text-muted">GA4 records {Math.round((gaAll.p / all.p) * 100)}% of store purchases. Use the store count for revenue and orders; use GA4 for behaviour.</p>}
        </Section></div>
      </div>}
      <div className="grid gap-6 lg:grid-cols-2">
        {['device', 'landing_page'].map((dim) => <Section key={dim} title={dim === 'device' ? 'By device' : 'By landing page'}>
          <Table><thead><tr><Th>{dim === 'device' ? 'Device' : 'Page'}</Th><Th className="text-right">Sessions</Th><Th className="text-right">Add to cart</Th><Th className="text-right">Purchases</Th><Th className="text-right">Conversion</Th></tr></thead>
            <tbody>{shop.filter((r) => r.dimension === dim).map((r) => <tr key={r.value}><Td className="max-w-64 truncate">{r.value}</Td><Td className="text-right">{Math.round(r.sessions).toLocaleString()}</Td><Td className="text-right"><Pct v={safeDiv(r.atc, r.sessions)} /></Td><Td className="text-right">{Math.round(r.p)}</Td><Td className="text-right"><Pct v={safeDiv(r.p, r.sessions)} d={2} /></Td></tr>)}</tbody></Table>
        </Section>)}
      </div>
      <Section title="Page speed" description="Core Web Vitals per page (PageSpeed Insights or manual entry). LCP above 2.5 s and CLS above 0.1 are flagged.">
        <Help><p>LCP: how long the main content takes to appear. CLS: how much the page jumps while loading. INP: how fast the page reacts to taps.</p></Help>
        <Table><thead><tr><Th>Page</Th><Th>Device</Th><Th className="text-right">Score</Th><Th className="text-right">LCP</Th><Th className="text-right">CLS</Th><Th className="text-right">INP</Th><Th>Source</Th></tr></thead>
          <tbody>{d.speed.map((s, i) => <tr key={i}><Td className="max-w-72 truncate text-xs">{s.url}</Td><Td>{s.strategy}</Td><Td className="text-right">{s.performance_score ?? '—'}</Td>
            <Td className="text-right">{s.lcp_ms ? `${(s.lcp_ms / 1000).toFixed(1)} s` : '—'} {s.lcp_ms > 2500 && <Status s="warning" />}</Td><Td className="text-right">{s.cls ?? '—'} {s.cls > 0.1 && <Status s="warning" />}</Td><Td className="text-right">{s.inp_ms ? `${s.inp_ms} ms` : '—'}</Td><Td className="text-xs text-muted">{s.source}</Td></tr>)}
            {d.speed.length === 0 && <tr><Td colSpan={7} className="text-center text-muted">No measurements yet.</Td></tr>}</tbody></Table>
      </Section>
    </>
  );
}

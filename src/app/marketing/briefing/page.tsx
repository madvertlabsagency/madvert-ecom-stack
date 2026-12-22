import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { dailyBriefing } from '@/modules/growth/reports';
import { CLASS_LABEL } from '@/modules/growth/engine';
import { LinkButton, PageHeader } from '@/components/ui';
import { Delta, Flash, KV, Money, MoneyNotice, Ratio, Section, Status } from '@/components/growth/ui';
import { pctChange } from '@/modules/growth/metrics';
import { PrintButton } from '@/components/growth/client';

export const metadata = { title: 'Daily briefing' };
export default async function Briefing({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const b = await read(staff, (tx) => dailyBriefing(tx, staff.brand.id, staff.today, cur));
  const y = b.yesterday, w = b.weekBefore;
  const avg = (v: number) => v / 7;
  const todo = [...b.alerts.filter((a) => a.severity === 'critical'), ...b.alerts.filter((a) => a.severity === 'warning')].slice(0, 6);
  return (
    <>
      <PageHeader title={`Daily briefing · ${staff.today}`} description="Built from the figures only (no AI needed). Yesterday is compared with the daily average of the 7 days before it." actions={<><PrintButton /><LinkButton href="/marketing/reports" size="sm" variant="outline">Download PDF</LinkButton></>} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Yesterday">
          <div className="px-5 py-3">
            <KV k="Net revenue" v={<><Money v={y.netRevenue} cur={cur} hide={hide} /> <Delta v={pctChange(y.netRevenue, avg(w.netRevenue))} /></>} />
            <KV k="Orders" v={<>{y.orders} <Delta v={pctChange(y.orders, avg(w.orders))} /></>} />
            <KV k="Ad spend" v={<><Money v={y.adSpend} cur={cur} hide={hide} /> <Delta v={pctChange(y.adSpend, avg(w.adSpend))} good="down" /></>} />
            <KV k="MER" v={<><Ratio v={y.mer} /> <Delta v={pctChange(y.mer, w.mer)} /></>} />
            <KV k="Cost per order" v={<><Money v={y.cpo} cur={cur} hide={hide} /> <Delta v={pctChange(y.cpo, w.cpo)} good="down" /></>} />
            <KV k="Contribution after marketing (est.)" v={<Money v={y.contributionAfterMarketing} cur={cur} hide={hide} signed />} />
          </div>
        </Section>
        <Section title="What the numbers say">
          <ul className="list-disc space-y-1.5 px-9 py-4 text-sm">{b.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </Section>
      </div>
      <Section title="Do today" description="Critical and warning alerts, highest first.">
        <ol className="divide-y divide-line">{todo.map((a) => <li key={a.id} className="px-5 py-3 text-sm"><Status s={a.severity} /> <a href={a.href ?? '/marketing/alerts'} className="font-semibold hover:text-electric">{a.title}</a><p className="text-xs text-muted">{a.recommendation} · Owner: {a.owner}</p></li>)}
          {todo.length === 0 && <li className="px-5 py-6 text-center text-xs text-muted">Nothing urgent. Keep the testing cadence.</li>}</ol>
      </Section>
      <Section title="Campaign status (30 days)">
        <ul className="divide-y divide-line">{b.intel.filter((c) => c.ad.spend > 0).map((c) => <li key={c.c.id} className="flex flex-wrap justify-between gap-2 px-5 py-2.5 text-sm"><a className="font-semibold text-electric" href={`/marketing/campaigns/${c.c.id}`}>{c.c.name}</a><span>{CLASS_LABEL[c.cls]} · <Money v={c.eff.contributionAfterAds} cur={cur} hide={hide} signed /> after ads</span></li>)}</ul>
      </Section>
    </>
  );
}

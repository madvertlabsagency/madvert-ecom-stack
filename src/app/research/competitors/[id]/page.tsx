import { notFound } from 'next/navigation';
import { requireResearch, read } from '@/modules/research/context';
import { formatMinor } from '@/modules/profit/money';
import { Button, Empty, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Fictional, Ext, KV, Reliability , dt } from '@/components/research/ui';
import { observeNoteAction, observeProductAction, watchlistAction } from '../../actions';

export const metadata = { title: 'Competitor' };
const price = (v: unknown, cur: string) => (v === null || v === undefined ? '—' : formatMinor(Number(v), cur));

export default async function Competitor({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const staff = await requireResearch();
  const d = await read(staff, async (tx) => {
    const [c] = await tx`select * from research.competitors where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!c) return null;
    const products = await tx`select * from research.competitor_products where competitor_id = ${id} order by name`;
    const obs = await tx`select o.*, p.name as product from research.observations o left join research.competitor_products p on p.id = o.product_id where o.competitor_id = ${id} order by observed_at desc limit 100`;
    const ads = await tx`select id, code, platform, hook, offer, last_seen::text as l from research.ad_records where competitor_id = ${id} order by last_seen desc nulls last limit 20`;
    const reviews = await tx`select count(*)::int n, avg(rating)::numeric(3,2) avg from research.review_observations where competitor_id = ${id}`;
    const ev = await tx`select id, title, url, reliability, observed_on::text as on from research.evidence where competitor_id = ${id} order by observed_on desc limit 20`;
    const snaps = await tx`select url, status, title, fetched_at from research.page_snapshots where competitor_id = ${id} order by fetched_at desc limit 5`;
    return { c, products, obs, ads, reviews: reviews[0]!, ev, snaps };
  });
  if (!d) notFound();
  const { c } = d;
  const here = `/research/competitors/${id}`;
  return (
    <>
      <PageHeader title={c.name} description={<>{human(c.kind)} competitor · {c.country ?? '—'} · last researched {dt(c.last_researched_on ?? '—')} <Fictional on={c.is_fictional} /></>}
        actions={staff.caps.operate && <form action={watchlistAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="on" value={c.watchlist ? '0' : '1'} /><Button size="sm" variant={c.watchlist ? 'outline' : 'accent'}>{c.watchlist ? 'Remove from watchlist' : 'Add to watchlist'}</Button></form>} />
      <Flash sp={sp} />
      {c.third_party_estimates && <Notice tone="info"><b>Third-party estimate (not verified):</b> {c.third_party_estimates}</Notice>}
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Profile">
          <div className="p-5">{[['Website', <Ext key="w" href={c.website} />], ['Markets', (c.markets as string[]).join(', ') || '—'], ['Categories', (c.categories as string[]).join(', ') || '—'], ['Positioning', c.positioning], ['Audience (hypothesis)', c.audience_hypothesis],
            ['Price range', c.price_range], ['Shipping', c.shipping_terms], ['Returns', c.return_policy], ['Trust signals', c.trust_signals], ['Claims made', c.claims], ['Strengths', c.strengths], ['Weaknesses', c.weaknesses], ['Our differentiation', c.differentiation],
            ['Reviews recorded', `${d.reviews.n}${d.reviews.avg ? ` · average ${d.reviews.avg} of the recorded ones` : ''}`]].map(([k, v]) => <KV key={String(k)} k={k} v={v ?? '—'} />)}
            {Object.values(c.social_links as Record<string, string>).map((u) => <div key={u} className="text-xs"><Ext href={u} /></div>)}
          </div>
        </Section>
        <Section title="Public-page monitor" description={c.watchlist ? 'Watchlisted: the scheduled monitor fetches the homepage when the schedule is on (robots.txt respected, no login, no CAPTCHA bypass).' : 'Add to the watchlist to include this competitor in scheduled snapshots.'}>
          {d.snaps.length ? <Table><thead><tr><Th>Fetched</Th><Th>Status</Th><Th>Title</Th></tr></thead><tbody>{d.snaps.map((s, i) => <tr key={i}><Td className="text-xs">{new Date(s.fetched_at).toISOString().slice(0, 16).replace('T', ' ')}</Td><Td className="text-xs">{human(s.status)}</Td><Td className="text-xs">{s.title}</Td></tr>)}</tbody></Table> : <Empty title="No snapshots yet" />}
        </Section>
      </div>
      <Section title={`Products (${d.products.length})`} description="Last observed values. Every change is kept in the history below.">
        {d.products.length === 0 ? <Empty title="No products recorded" /> : (
          <Table><thead><tr><Th>Product</Th><Th>List price</Th><Th>Sale price</Th><Th>Offer</Th><Th>Available</Th><Th>First seen</Th><Th>Last seen</Th></tr></thead><tbody>
            {d.products.map((p) => <tr key={p.id}><Td><Ext href={p.url}>{p.name}</Ext></Td><Td>{price(p.price_minor, p.currency)}</Td><Td>{price(p.sale_price_minor, p.currency)}</Td><Td className="text-xs">{p.offer ?? '—'}</Td><Td className="text-xs">{p.available === null ? '—' : p.available ? 'Yes' : 'No'}</Td><Td className="text-xs">{dt(p.first_seen)}</Td><Td className="text-xs">{dt(p.last_seen)}</Td></tr>)}
          </tbody></Table>)}
      </Section>
      {staff.caps.operate ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Section title="Record a product observation" description="Creates the product on first sight; records price, discount, offer and availability changes against the last observation.">
            <form action={observeProductAction}><input type="hidden" name="competitorId" value={id} /><input type="hidden" name="back" value={here} />
              <Grid cols={2}><F label="Product name" name="name" required list="cp" /><datalist id="cp">{d.products.map((p) => <option key={p.id} value={p.name} />)}</datalist>
                <F label="Product link" name="url" /><F label="List price" name="price" inputMode="decimal" /><F label="Sale price (if discounted)" name="salePrice" inputMode="decimal" />
                <F label="Currency" name="currency" defaultValue={staff.settings.currency} maxLength={3} /><F label="Offer shown" name="offer" /><S label="Available" name="available" options={[['', 'Not checked'], ['yes', 'In stock'], ['no', 'Out of stock']]} /><F label="Observed on" name="observedOn" type="date" /></Grid>
              <div className="border-t border-line px-5 py-4"><Button size="sm">Record</Button></div></form>
          </Section>
          <Section title="Record another change" description="Messaging, homepage, shipping, content or review-trend changes you observed.">
            <form action={observeNoteAction}><input type="hidden" name="competitorId" value={id} /><input type="hidden" name="back" value={here} />
              <Grid cols={2}><S label="Kind" name="kind" options={['messaging', 'homepage', 'shipping', 'content', 'review_trend', 'offer']} /><F label="Observed on" name="observedOn" type="date" />
                <T label="What changed" name="summary" rows={2} required className="md:col-span-2" /><F label="Source link" name="url" className="md:col-span-2" /></Grid>
              <div className="border-t border-line px-5 py-4"><Button size="sm">Record</Button></div></form>
          </Section>
        </div>) : <CanNot what="record observations" />}
      <Section title="Change history" description="Append-only. Source: manual, import, collector or agent.">
        {d.obs.length === 0 ? <Empty title="No observations" /> : (
          <Table><thead><tr><Th>Observed</Th><Th>Change</Th><Th>Product</Th><Th>From</Th><Th>To</Th><Th>Summary</Th><Th>Source</Th></tr></thead><tbody>
            {d.obs.map((o) => { const isPrice = ['price', 'discount'].includes(o.kind); const fmt = (v: string | null) => (v && isPrice && /^\d+$/.test(v) ? formatMinor(Number(v), o.currency ?? 'PKR') : v ?? '—'); return (
              <tr key={o.id}><Td className="whitespace-nowrap text-xs">{new Date(o.observed_at).toISOString().slice(0, 10)}</Td><Td className="text-xs">{human(o.kind)}</Td><Td className="text-xs">{o.product ?? '—'}</Td><Td className="text-xs">{fmt(o.old_value)}</Td><Td className="text-xs">{fmt(o.new_value)}</Td><Td className="max-w-sm text-xs">{o.summary}{o.source_url && <> · <Ext href={o.source_url}>source</Ext></>}</Td><Td className="text-xs">{o.source}</Td></tr>); })}
          </tbody></Table>)}
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Recorded ads">{d.ads.length ? <ul className="divide-y divide-line">{d.ads.map((a) => <li key={a.id} className="px-5 py-2 text-xs"><b>{a.code}</b> · {a.platform} · {a.hook ?? '—'} {a.offer && `· ${a.offer}`} <span className="text-muted">· last seen {a.l ?? '—'}</span></li>)}</ul> : <Empty title="None" />}</Section>
        <Section title="Evidence">{d.ev.length ? <ul className="divide-y divide-line">{d.ev.map((e) => <li key={e.id} className="flex items-center justify-between gap-2 px-5 py-2 text-xs"><span><Ext href={e.url}>{e.title}</Ext> <span className="text-muted">· {e.on}</span></span><Reliability r={e.reliability} /></li>)}</ul> : <Empty title="None" />}</Section>
      </div>
    </>
  );
}

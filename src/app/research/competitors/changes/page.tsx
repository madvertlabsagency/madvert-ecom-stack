import { requireResearch, read } from '@/modules/research/context';
import { formatMinor } from '@/modules/profit/money';
import { Button, Empty, PageHeader, Table, Td, Th, Select } from '@/components/ui';
import { Flash, Section, human, F, S, Grid, CanNot, Ext, Fictional , dt } from '@/components/research/ui';
import { observeProductAction } from '../../actions';

export const metadata = { title: 'Price & offer monitor' };
export default async function Changes({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const kind = ['price', 'discount', 'offer', 'availability', 'launch', 'messaging', 'homepage', 'shipping', 'ad'].includes(sp.kind ?? '') ? sp.kind! : '';
  const days = Math.min(365, Math.max(7, Number(sp.days) || 90));
  const d = await read(staff, async (tx) => ({
    rows: await tx`select o.*, c.name as competitor, c.id as cid, c.watchlist, p.name as product from research.observations o join research.competitors c on c.id = o.competitor_id left join research.competitor_products p on p.id = o.product_id
      where o.brand_id = ${staff.brand.id} and o.observed_at > now() - make_interval(days => ${days}) and (${kind} = '' or o.kind = ${kind}) order by o.observed_at desc limit 500`,
    comps: await tx`select id, name from research.competitors where brand_id = ${staff.brand.id} order by name`,
  }));
  const fmt = (o: Record<string, unknown>, v: unknown) => (v !== null && ['price', 'discount'].includes(String(o.kind)) && /^\d+$/.test(String(v)) ? formatMinor(Number(v), String(o.currency ?? 'PKR')) : (v as string) ?? '—');
  const change = (o: Record<string, unknown>) => {
    if (o.kind !== 'price' || !o.old_value || !o.new_value) return null;
    const a = Number(o.old_value), b = Number(o.new_value); if (!a) return null;
    const p = ((b - a) / a) * 100; return <span className={p < 0 ? 'font-semibold text-red-600' : 'font-semibold text-emerald-600'}>{p > 0 ? '+' : ''}{p.toFixed(1)}%</span>;
  };
  return (
    <>
      <PageHeader title="Price & offer monitor" description="Every recorded change in competitor prices, discounts, offers, availability, launches and messaging. Changes of 10% or more on the watchlist raise an alert." />
      <Flash sp={sp} />
      <Section title={`${d.rows.length} changes in the last ${days} days`} action={
        <form className="flex gap-2"><Select name="kind" defaultValue={kind} className="w-40"><option value="">All changes</option>{['price', 'discount', 'offer', 'availability', 'launch', 'messaging', 'homepage', 'shipping', 'ad'].map((k) => <option key={k} value={k}>{human(k)}</option>)}</Select>
          <Select name="days" defaultValue={String(days)} className="w-32">{[30, 90, 180, 365].map((n) => <option key={n} value={n}>{n} days</option>)}</Select><Button size="sm" variant="outline">Show</Button></form>}>
        {d.rows.length === 0 ? <Empty title="No changes recorded">Record what you see on competitor sites below, or turn on watchlist snapshots in settings.</Empty> : (
          <Table><thead><tr><Th>Observed</Th><Th>Competitor</Th><Th>Product</Th><Th>Change</Th><Th>From</Th><Th>To</Th><Th>Δ</Th><Th>Summary</Th><Th>Source</Th></tr></thead><tbody>
            {d.rows.map((o) => <tr key={o.id}><Td className="whitespace-nowrap text-xs">{new Date(o.observed_at).toISOString().slice(0, 10)}</Td><Td><a href={`/research/competitors/${o.cid}`} className="text-xs font-semibold hover:underline">{o.competitor}</a>{o.watchlist && <span className="ml-1 text-[10px] text-muted">watched</span>} <Fictional on={o.is_fictional} /></Td>
              <Td className="text-xs">{o.product ?? '—'}</Td><Td className="text-xs">{human(o.kind)}</Td><Td className="text-xs">{fmt(o, o.old_value)}</Td><Td className="text-xs">{fmt(o, o.new_value)}</Td><Td className="text-xs">{change(o)}</Td>
              <Td className="max-w-xs text-xs">{o.summary}</Td><Td className="text-xs">{o.source_url ? <Ext href={o.source_url}>{o.source}</Ext> : o.source}</Td></tr>)}
          </tbody></Table>)}
      </Section>
      <Section id="observe" title="Record a price or offer" description="Type what you see on the competitor's page today. The first observation of a product is recorded as a launch.">
        {!staff.caps.operate ? <CanNot what="record observations" /> : d.comps.length === 0 ? <Empty title="Add a competitor first" /> : (
          <form action={observeProductAction}><input type="hidden" name="back" value="/research/competitors/changes" />
            <Grid cols={4}><S label="Competitor" name="competitorId" options={d.comps.map((c) => [c.id, c.name] as [string, string])} /><F label="Product" name="name" required /><F label="Product link" name="url" /><F label="Observed on" name="observedOn" type="date" defaultValue={staff.today} />
              <F label="List price" name="price" inputMode="decimal" /><F label="Sale price" name="salePrice" inputMode="decimal" /><F label="Currency" name="currency" defaultValue={staff.settings.currency} maxLength={3} /><F label="Offer" name="offer" />
              <S label="Available" name="available" options={[['', 'Not checked'], ['yes', 'In stock'], ['no', 'Out of stock']]} /></Grid>
            <div className="border-t border-line px-5 py-4"><Button size="sm">Record observation</Button></div></form>)}
      </Section>
    </>
  );
}

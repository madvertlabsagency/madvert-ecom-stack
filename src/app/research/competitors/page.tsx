import { requireResearch, read } from '@/modules/research/context';
import { Button, Empty, PageHeader, Table, Td, Th, Input } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Fictional, Ext } from '@/components/research/ui';
import { createCompetitorAction, watchlistAction } from '../actions';

export const metadata = { title: 'Competitors' };
export default async function Competitors({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const q = (sp.q ?? '').trim();
  const rows = await read(staff, (tx) => tx`select c.*, (select count(*)::int from research.competitor_products p where p.competitor_id = c.id) products,
      (select max(observed_at)::date::text from research.observations o where o.competitor_id = c.id) last_change
    from research.competitors c where brand_id = ${staff.brand.id} and (${q} = '' or name ilike ${'%' + q + '%'} or coalesce(domain, '') ilike ${'%' + q + '%'} or array_to_string(categories, ' ') ilike ${'%' + q + '%'})
    order by watchlist desc, name`);
  return (
    <>
      <PageHeader title="Competitor intelligence" description="What is publicly observable about each competitor, with dates. Revenue, ad spend, sales volume, profitability and conversion rates are never estimated here; third-party figures are stored only as labelled estimates with their source." />
      <Flash sp={sp} />
      <Section title={`${rows.length} competitors`} action={<form className="flex gap-2"><Input name="q" defaultValue={q} placeholder="Search name, domain, category" className="w-56" /><Button size="sm" variant="outline">Search</Button></form>}>
        {rows.length === 0 ? <Empty title="No competitors yet">Add one below.</Empty> : (
          <Table><thead><tr><Th>Competitor</Th><Th>Type</Th><Th>Website</Th><Th>Markets</Th><Th>Positioning</Th><Th>Price range</Th><Th>Products</Th><Th>Last change</Th><Th>Watchlist</Th></tr></thead><tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <Td><a href={`/research/competitors/${c.id}`} className="font-semibold text-electric hover:underline">{c.name}</a> <Fictional on={c.is_fictional} /><div className="text-[11px] text-muted">{(c.categories as string[]).join(', ')}</div></Td>
                <Td className="text-xs">{human(c.kind)}</Td><Td className="text-xs"><Ext href={c.website}>{c.domain}</Ext></Td><Td className="text-xs">{(c.markets as string[]).join(' ')}</Td>
                <Td className="max-w-xs text-xs">{c.positioning}</Td><Td className="text-xs">{c.price_range}</Td><Td className="text-xs">{c.products}</Td><Td className="whitespace-nowrap text-xs text-muted">{c.last_change ?? '—'}</Td>
                <Td>{staff.caps.operate ? <form action={watchlistAction}><input type="hidden" name="id" value={c.id} /><input type="hidden" name="on" value={c.watchlist ? '0' : '1'} /><input type="hidden" name="back" value="/research/competitors" /><Button size="sm" variant={c.watchlist ? 'outline' : 'ghost'}>{c.watchlist ? 'Watching' : 'Watch'}</Button></form> : c.watchlist ? 'Yes' : ''}</Td>
              </tr>))}
          </tbody></Table>)}
      </Section>
      <Section id="new" title="Add competitor" description="Duplicates are detected by website domain and name. Audience is always a hypothesis.">
        {!staff.caps.operate ? <CanNot what="add competitors" /> : (
          <form action={createCompetitorAction}>
            <Grid>
              <F label="Name" name="name" required /><F label="Website" name="website" placeholder="example.com" /><S label="Type" name="kind" options={['direct', 'indirect', 'aspirational', 'substitute']} />
              <F label="Country" name="country" placeholder="PK" maxLength={2} /><F label="Markets served" name="markets" placeholder="PK AE" /><F label="Categories (comma separated)" name="categories" />
              <T label="Positioning (as they present it)" name="positioning" rows={2} /><T label="Audience (hypothesis)" name="audienceHypothesis" rows={2} /><F label="Price range observed" name="priceRange" />
              <F label="Shipping terms" name="shippingTerms" /><F label="Return policy" name="returnPolicy" /><T label="Social links (one per line)" name="socialLinks" rows={2} />
              <T label="Trust signals (reviews, certificates shown, guarantees)" name="trustSignals" rows={2} /><T label="Claims made" name="claims" rows={2} /><T label="Strengths" name="strengths" rows={2} />
              <T label="Weaknesses" name="weaknesses" rows={2} /><T label="Our differentiation opportunity" name="differentiation" rows={2} />
              <T label="Third-party estimates" name="thirdPartyEstimates" rows={2} hint='Must say "estimate" and name the source and date' />
            </Grid>
            <div className="border-t border-line px-5 py-4"><Button size="sm">Add competitor</Button></div>
          </form>)}
      </Section>
    </>
  );
}

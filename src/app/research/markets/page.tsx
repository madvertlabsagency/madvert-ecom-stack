import { requireResearch, read } from '@/modules/research/context';
import { MARKET_CRITERIA } from '@/modules/research/scoring';
import { Button, Empty, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, F, T, Grid, CanNot, KV, Fictional , dt } from '@/components/research/ui';
import { upsertMarketAction } from '../actions';

export const metadata = { title: 'Markets' };
export default async function Markets({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const d = await read(staff, async (tx) => ({
    markets: await tx`select * from research.markets where brand_id = ${staff.brand.id} order by name`,
    grid: await tx`select o.id, o.code, o.name, m.country, ma.score from research.market_assessments ma join research.opportunities o on o.id = ma.opportunity_id join research.markets m on m.id = ma.market_id where ma.brand_id = ${staff.brand.id} order by o.code`,
  }));
  const countries = [...new Set(d.grid.map((g) => g.country as string))].sort();
  const opps = [...new Map(d.grid.map((g) => [g.id, g])).values()];
  const edit = d.markets.find((m) => m.country === sp.edit);
  return (
    <>
      <PageHeader title="Market intelligence" description="Country profiles with sources and review dates, and market-entry comparisons per opportunity. No market-size or growth figures are stored unless you record them with a source. Regulations change: always confirm with the official source before acting." />
      <Flash sp={sp} />
      <Section title="Market-entry comparison" description={`Score per opportunity and country (0–100) from ratings on: ${MARKET_CRITERIA.map((c) => c.label.toLowerCase()).join(', ')}. Rate from the opportunity page.`}>
        {opps.length === 0 ? <Empty title="No assessments yet">Open an opportunity and use “Assess a market”.</Empty> : (
          <Table><thead><tr><Th>Opportunity</Th>{countries.map((c) => <Th key={c}>{c}</Th>)}</tr></thead><tbody>
            {opps.map((o) => <tr key={o.id}><Td><a className="text-xs font-semibold text-electric hover:underline" href={`/research/opportunities/${o.id}#markets`}>{o.code} {o.name}</a></Td>
              {countries.map((c) => { const g = d.grid.find((x) => x.id === o.id && x.country === c); return <Td key={c} className="text-xs tabular-nums">{g?.score ?? '—'}</Td>; })}</tr>)}
          </tbody></Table>)}
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        {d.markets.map((m) => (
          <Section key={m.id} title={`${m.name} (${m.country})`} description={<>{m.currency ?? ''} · reviewed {m.last_reviewed_on ? dt(m.last_reviewed_on) : 'never'} <Fictional on={m.is_fictional} /></>} action={staff.caps.operate && <a href={`/research/markets?edit=${m.country}#edit`} className="text-xs text-electric">Edit</a>}>
            <div className="p-5">{[['Payment methods', m.payment_methods], ['COD suitability', m.cod_suitability], ['Delivery expectations', m.delivery_expectations], ['Channels', m.channels], ['Advertising', m.advertising_notes], ['Localization', m.localization],
              ['Import requirements', m.import_requirements], ['Regulatory notes', m.regulatory_notes], ['Risks', m.risks], ['Customer preferences', m.customer_preferences], ['Sources', m.sources]].map(([k, v]) => <KV key={k} k={k} v={v ?? <span className="font-normal text-muted">Not researched</span>} />)}</div>
          </Section>))}
      </div>
      <Section id="edit" title={edit ? `Edit ${edit.name}` : 'Add or update a market'} description="Regulatory and import notes need their sources (official links and the date you checked).">
        {!staff.caps.operate ? <CanNot what="edit markets" /> : (
          <form action={upsertMarketAction}><Grid>
            <F label="Country code" name="country" defaultValue={edit?.country ?? ''} maxLength={2} required /><F label="Name" name="name" defaultValue={edit?.name ?? ''} required /><F label="Currency" name="currency" defaultValue={edit?.currency ?? ''} maxLength={3} />
            {([['paymentMethods', 'payment_methods', 'Payment methods'], ['codSuitability', 'cod_suitability', 'COD suitability'], ['deliveryExpectations', 'delivery_expectations', 'Delivery expectations'], ['channels', 'channels', 'Channels'],
              ['advertisingNotes', 'advertising_notes', 'Advertising'], ['localization', 'localization', 'Localization'], ['importRequirements', 'import_requirements', 'Import requirements'], ['regulatoryNotes', 'regulatory_notes', 'Regulatory notes'],
              ['risks', 'risks', 'Risks'], ['customerPreferences', 'customer_preferences', 'Customer preferences'], ['sources', 'sources', 'Sources (links + date checked)']] as const).map(([n, col, l]) => <T key={n} label={l} name={n} rows={2} defaultValue={edit?.[col] ?? ''} />)}
            <F label="Last reviewed on" name="lastReviewedOn" type="date" defaultValue={edit?.last_reviewed_on ? dt(edit.last_reviewed_on) : staff.today} />
          </Grid><div className="border-t border-line px-5 py-4"><Button size="sm">Save market</Button></div></form>)}
      </Section>
    </>
  );
}

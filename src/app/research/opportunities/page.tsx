import { requireResearch, read } from '@/modules/research/context';
import { ORIGINS, STAGES } from '@/modules/research/operations';
import { VERDICT_LABEL } from '@/modules/research/scoring';
import { Button, Empty, PageHeader, Table, Td, Th, Select, Input } from '@/components/ui';
import { Flash, Section, VerdictBadge, Score, human, F, T, S, Grid, Check, CanNot, Fictional } from '@/components/research/ui';
import { createOpportunityAction, shortlistAction } from '../actions';

export const metadata = { title: 'Opportunities' };
export default async function Opportunities({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const q = (sp.q ?? '').trim();
  const rows = await read(staff, (tx) => tx`select id, code, name, category, origin, stage, verdict, score, coverage, confidence, shortlisted, target_markets, researched_on::text as on, is_fictional,
      (select count(*)::int from research.evidence e where e.opportunity_id = o.id) as evidence
    from research.opportunities o where brand_id = ${staff.brand.id}
      and (${q} = '' or name ilike ${'%' + q + '%'} or code ilike ${q + '%'} or coalesce(category, '') ilike ${'%' + q + '%'})
      and (${sp.verdict ?? ''} = '' or verdict = ${sp.verdict ?? ''}) and (${sp.stage ?? ''} = '' or stage = ${sp.stage ?? ''}) and (${sp.shortlisted ?? ''} = '' or shortlisted)
    order by shortlisted desc, score desc nulls last, code`);
  const path = `/research/opportunities?${new URLSearchParams(Object.entries(sp).filter(([k]) => ['q', 'verdict', 'stage', 'shortlisted'].includes(k))).toString()}`;
  return (
    <>
      <PageHeader title="Product opportunities" description="Every idea gets a code, a duplicate check, a deterministic score with its evidence coverage, and a validation stage. Ratings are 0–5 judgements recorded by people, each with its note." />
      <Flash sp={sp} />
      <Section title={`${rows.length} opportunities`} action={
        <form className="flex flex-wrap gap-2">
          <Input name="q" defaultValue={q} placeholder="Search name, code, category" className="w-56" />
          <Select name="verdict" defaultValue={sp.verdict ?? ''} className="w-48"><option value="">Any verdict</option>{Object.entries(VERDICT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select name="stage" defaultValue={sp.stage ?? ''} className="w-44"><option value="">Any stage</option>{[...STAGES, 'rejected'].map((s) => <option key={s} value={s}>{human(s)}</option>)}</Select>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="shortlisted" value="1" defaultChecked={Boolean(sp.shortlisted)} />Shortlist</label>
          <Button size="sm" variant="outline">Filter</Button>
        </form>}>
        {rows.length === 0 ? <Empty title="No opportunities match">Add one below, or clear the filters.</Empty> : (
          <Table><thead><tr><Th>Code</Th><Th>Opportunity</Th><Th>Score</Th><Th>Verdict</Th><Th>Stage</Th><Th>Markets</Th><Th>Evidence</Th><Th>Confidence</Th><Th>Researched</Th><Th /></tr></thead><tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <Td className="text-xs text-muted">{o.code}</Td>
                <Td><a href={`/research/opportunities/${o.id}`} className="font-semibold text-electric hover:underline">{o.name}</a> <Fictional on={o.is_fictional} /><div className="text-[11px] text-muted">{o.category ?? 'No category'} · {human(o.origin)}</div></Td>
                <Td><Score score={o.score} coverage={o.coverage} /></Td><Td><VerdictBadge v={o.verdict} /></Td><Td className="text-xs">{human(o.stage)}</Td>
                <Td className="text-xs">{(o.target_markets as string[]).join(' ') || '—'}</Td><Td className="text-xs">{o.evidence}</Td><Td className="text-xs">{human(o.confidence)}</Td><Td className="whitespace-nowrap text-xs text-muted">{o.on}</Td>
                <Td>{staff.caps.operate && <form action={shortlistAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="on" value={o.shortlisted ? '0' : '1'} /><input type="hidden" name="back" value={path} /><Button size="sm" variant="ghost">{o.shortlisted ? 'Unshortlist' : 'Shortlist'}</Button></form>}</Td>
              </tr>))}
          </tbody></Table>)}
      </Section>
      <Section id="new" title="New opportunity" description="Record what you know now; leave unknowns empty rather than guessing. The name is checked against existing opportunities for exact and likely duplicates.">
        {!staff.caps.operate ? <CanNot what="add opportunities" /> : (
          <form action={createOpportunityAction}>
            <Grid>
              <F label="Product name" name="name" required placeholder="e.g. Shilajit honey sachets" />
              <F label="Category" name="category" placeholder="e.g. Honey & spreads" />
              <S label="Origin" name="origin" options={ORIGINS} />
              <T label="Customer problem" name="customerProblem" rows={3} className="md:col-span-2" />
              <F label="Target customer" name="targetCustomer" />
              <F label="Target markets" name="targetMarkets" placeholder="PK AE" hint="Two-letter country codes" />
              <F label="Product format" name="productFormat" placeholder="Jar, sachet, gummies…" />
              <F label="Linked SKU (optional)" name="productSku" hint="Links Profit costs and Supply stock when the SKU exists" />
              <F label={`Expected selling price (${staff.settings.currency})`} name="expectedPrice" inputMode="decimal" />
              <F label={`Expected landed cost (${staff.settings.currency})`} name="expectedLandedCost" inputMode="decimal" />
              <F label="Indicative competitor prices" name="indicativePrices" placeholder="Where seen, with dates" />
              <S label="Repeat potential" name="repeatPotential" options={[['', '—'], 'low', 'medium', 'high']} />
              <S label="Regulatory complexity" name="regulatoryComplexity" options={[['', '—'], 'low', 'medium', 'high']} />
              <S label="Shipping complexity" name="shippingComplexity" options={[['', '—'], 'low', 'medium', 'high']} />
              <T label="Demand evidence summary" name="demandSummary" rows={2} />
              <T label="Competition summary" name="competitionSummary" rows={2} />
              <T label="Differentiation opportunity" name="differentiation" rows={2} />
              <T label="Quality risks" name="qualityRisks" rows={2} />
              <F label="Shelf-life notes" name="shelfLifeNotes" />
              <S label="Confidence" name="confidence" options={['low', 'medium', 'high']} />
            </Grid>
            <div className="flex items-center gap-4 border-t border-line px-5 py-4"><Button>Add opportunity</Button><Check name="allowSimilar" label="This is a different product from a similar existing one" /></div>
          </form>)}
      </Section>
    </>
  );
}

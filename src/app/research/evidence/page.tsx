import { requireResearch, read } from '@/modules/research/context';
import { EVIDENCE_CATEGORIES, EVIDENCE_KINDS } from '@/modules/research/operations';
import { Button, Empty, Input, Notice, PageHeader, Table, Td, Th, Select } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Ext, Fictional, Reliability, Status , dt } from '@/components/research/ui';
import { addEvidenceAction, reviewEvidenceAction } from '../actions';

export const metadata = { title: 'Evidence & compliance' };
export default async function Evidence({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const cat = (EVIDENCE_CATEGORIES as readonly string[]).includes(sp.category ?? '') ? sp.category! : '';
  const pending = sp.review === 'pending';
  const q = (sp.q ?? '').trim();
  const d = await read(staff, async (tx) => ({
    rows: await tx`select e.*, o.code, o.name as opp, c.name as competitor from research.evidence e left join research.opportunities o on o.id = e.opportunity_id left join research.competitors c on c.id = e.competitor_id
      where e.brand_id = ${staff.brand.id} and (${cat} = '' or e.category = ${cat}) and (${pending} = false or e.review_status = 'pending')
        and (${q} = '' or e.title ilike ${'%' + q + '%'} or coalesce(e.ingredient, '') ilike ${'%' + q + '%'} or coalesce(e.excerpt, '') ilike ${'%' + q + '%'})
      order by (e.review_status = 'pending') desc, e.observed_on desc nulls last limit 500`,
    opps: await tx`select id, code, name from research.opportunities where brand_id = ${staff.brand.id} order by code`,
  }));
  const back = `/research/evidence?${new URLSearchParams(Object.entries(sp).filter(([k]) => ['category', 'review', 'q'].includes(k))).toString()}`;
  return (
    <>
      <PageHeader title="Evidence & compliance repository" description="Sources, studies, regulations, certificates and claim substantiation, with versions and review status. Ingredient-level research is not evidence about our finished product." />
      <Flash sp={sp} />
      <Notice tone="warn">AI never certifies safety, approves a formulation or decides regulatory compliance. Scientific, regulatory, quality and claim evidence waits for a qualified person to review it, and unreviewed claims cannot reach Marketing.</Notice>
      <Section title={`${d.rows.length} records`} action={
        <form className="flex flex-wrap gap-2"><Input name="q" defaultValue={q} placeholder="Search title, ingredient" className="w-48" />
          <Select name="category" defaultValue={cat} className="w-40"><option value="">All categories</option>{EVIDENCE_CATEGORIES.map((c) => <option key={c} value={c}>{human(c)}</option>)}</Select>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="review" value="pending" defaultChecked={pending} />Waiting for review</label><Button size="sm" variant="outline">Filter</Button></form>}>
        {d.rows.length === 0 ? <Empty title="No evidence" /> : (
          <Table><thead><tr><Th>Evidence</Th><Th>For</Th><Th>Source</Th><Th>Dates</Th><Th>Reliability</Th><Th>Review</Th></tr></thead><tbody>
            {d.rows.map((e) => (
              <tr key={e.id}>
                <Td className="max-w-md"><p className="text-[11px] text-muted">{human(e.category)} · {human(e.kind)} · v{e.version}</p><span className="text-sm font-semibold">{e.title}</span> <Fictional on={e.is_fictional} />
                  {e.excerpt && <p className="text-xs text-muted">{e.excerpt}</p>}
                  {e.category === 'scientific' && <p className="mt-1 text-[11px]">{e.study_type} · population: {e.population ?? '—'} · ingredient: {e.ingredient} · <b>{human(e.evidence_level)}-level</b><br />Limitations: {e.limitations}{e.relevance && <><br />Relevance: {e.relevance}</>}</p>}</Td>
                <Td className="text-xs">{e.code ? <a className="text-electric" href={`/research/opportunities/${e.opportunity_id}#evidence`}>{e.code}</a> : e.competitor ?? e.product_sku ?? '—'}</Td>
                <Td className="max-w-xs text-xs"><Ext href={e.url} />{e.source_name && <div className="text-muted">{e.source_name}</div>}</Td>
                <Td className="whitespace-nowrap text-xs">observed {e.observed_on ? dt(e.observed_on) : '—'}{e.published_on && <div className="text-muted">published {dt(e.published_on)}</div>}</Td>
                <Td><Reliability r={e.reliability} /></Td>
                <Td className="min-w-56">{e.review_status === 'not_required' ? <span className="text-xs text-muted">Not required</span> : e.review_status !== 'pending' ? <><Status s={e.review_status} /><div className="text-[11px] text-muted">{e.review_note}</div></> :
                  staff.caps.compliance ? (
                    <form action={reviewEvidenceAction} className="space-y-1"><input type="hidden" name="id" value={e.id} /><input type="hidden" name="back" value={back} /><Input name="note" placeholder="What you checked" required className="h-8 text-xs" />
                      <div className="flex gap-1"><Button size="sm" name="decision" value="approved" variant="outline">Approve</Button><Button size="sm" name="decision" value="rejected" variant="ghost">Reject</Button></div></form>) : <Status s="pending" />}</Td>
              </tr>))}
          </tbody></Table>)}
      </Section>
      <Section id="new" title="Add evidence" description="Scientific references need a link, study type, ingredient, limitations and the evidence level. A new record with the same link becomes a new version.">
        {!staff.caps.operate ? <CanNot what="add evidence" /> : (
          <form action={addEvidenceAction}><input type="hidden" name="back" value="/research/evidence" /><Grid>
            <S label="Category" name="category" options={EVIDENCE_CATEGORIES} /><S label="Kind" name="kind" options={EVIDENCE_KINDS} /><S label="Opportunity" name="opportunityId" options={[['', '—'], ...d.opps.map((o) => [o.id, `${o.code} ${o.name}`] as [string, string])]} />
            <F label="Title" name="title" required /><F label="Link" name="url" /><F label="Source name" name="sourceName" />
            <F label="Product SKU" name="productSku" /><F label="Market" name="market" maxLength={2} /><F label="Observed on" name="observedOn" type="date" /><F label="Published on" name="publishedOn" type="date" />
            <S label="Reliability" name="reliability" options={[['unverified', 'Unverified'], ['verified_fact', 'Verified fact (I checked the source)'], ['third_party_estimate', 'Third-party estimate'], ['hypothesis', 'Hypothesis']]} />
            <T label="Excerpt or summary" name="excerpt" rows={2} /><F label="Study type" name="studyType" /><F label="Population" name="population" /><F label="Ingredient" name="ingredient" />
            <S label="Evidence level" name="evidenceLevel" options={[['', '—'], ['ingredient', 'Ingredient-level'], ['finished_product', 'Our finished product'], ['not_applicable', 'Not applicable']]} />
            <T label="Limitations" name="limitations" rows={2} /><T label="Relevance to us" name="relevance" rows={2} />
          </Grid><div className="border-t border-line px-5 py-4"><Button size="sm">Add evidence</Button></div></form>)}
      </Section>
    </>
  );
}

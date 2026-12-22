import { requireResearch, read } from '@/modules/research/context';
import { SUPPLIER_FLOW } from '@/modules/research/operations';
import { Button, Empty, Input, PageHeader, Table, Td, Th, Notice } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Ext, Fictional, Status } from '@/components/research/ui';
import { createCandidateAction, moveCandidateAction, transferCandidateAction } from '../actions';

export const metadata = { title: 'Supplier discovery' };
export default async function Suppliers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const d = await read(staff, async (tx) => ({
    rows: await tx`select s.*, o.code, o.name as opp from research.supplier_candidates s left join research.opportunities o on o.id = s.opportunity_id where s.brand_id = ${staff.brand.id}
      order by case s.status when 'approved' then 0 when 'verified' then 1 when 'rejected' then 9 else 5 end, s.name`,
    opps: await tx`select id, code, name from research.opportunities where brand_id = ${staff.brand.id} and stage <> 'rejected' order by code`,
  }));
  return (
    <>
      <PageHeader title="Supplier discovery" description="Potential manufacturers, packaging and raw-material suppliers and labs, researched before they become real suppliers. Approved candidates transfer to Madvert Supply, which owns supplier records; Research never creates a competing one. Contacting a supplier is done by a person, outside the ERP." />
      <Flash sp={sp} />
      <Notice tone="info">Certifications shown are as claimed by the supplier until someone has reviewed the documents. Lead times are shown only with the source they came from.</Notice>
      <Section title={`${d.rows.length} candidates`}>
        {d.rows.length === 0 ? <Empty title="No candidates yet" /> : (
          <Table><thead><tr><Th>Candidate</Th><Th>Type</Th><Th>Location</Th><Th>Capabilities</Th><Th>MOQ · lead time</Th><Th>Certifications (claimed)</Th><Th>Sources</Th><Th>Status</Th><Th>Next</Th></tr></thead><tbody>
            {d.rows.map((c) => (
              <tr key={c.id}>
                <Td><span className="font-semibold">{c.name}</span> <Fictional on={c.is_fictional} /><div className="text-[11px] text-muted">{c.code ? `${c.code} ${c.opp}` : '—'}</div></Td>
                <Td className="text-xs">{human(c.kind)}</Td><Td className="text-xs">{[c.city, c.country].filter(Boolean).join(', ') || '—'}<div><Ext href={c.website} /></div></Td><Td className="max-w-xs text-xs">{c.capabilities ?? '—'}</Td>
                <Td className="text-xs">{c.moq_note ?? '—'}<div className="text-muted">{c.lead_time_note ?? ''}</div></Td><Td className="text-xs">{c.certifications_claimed ?? '—'}</Td>
                <Td className="text-xs">{(c.source_urls as string[]).map((u) => <div key={u}><Ext href={u} /></div>)}</Td>
                <Td><Status s={c.status === 'approved' ? 'approved' : c.status === 'rejected' ? 'rejected' : c.status === 'verified' ? 'validated' : 'pending'} /><div className="text-[11px] text-muted">{human(c.status)}</div>{c.verification_note && <div className="max-w-48 text-[11px]">{c.verification_note}</div>}</Td>
                <Td className="whitespace-nowrap">
                  {c.supply_supplier_id ? <a href={`/supply/suppliers/${c.supply_supplier_id}`} className="text-xs text-electric">In Supply</a> : staff.caps.operate && (
                    <div className="flex flex-col gap-1">
                      {(SUPPLIER_FLOW[c.status] ?? []).map((to) => (to === 'approved' && !staff.caps.approve ? null :
                        <form key={to} action={moveCandidateAction} className="flex gap-1"><input type="hidden" name="id" value={c.id} /><input type="hidden" name="to" value={to} />
                          {to === 'verified' && <Input name="note" placeholder="What was verified" className="h-8 w-40 text-xs" required />}
                          <Button size="sm" variant={to === 'rejected' ? 'ghost' : 'outline'}>{human(to)}</Button></form>))}
                      {c.status === 'approved' && staff.caps.approve && <form action={transferCandidateAction}><input type="hidden" name="id" value={c.id} /><Button size="sm">Transfer to Supply</Button></form>}
                    </div>)}
                </Td>
              </tr>))}
          </tbody></Table>)}
      </Section>
      <Section id="new" title="Add a candidate" description="Names already in Madvert Supply are refused: work with the existing supplier there.">
        {!staff.caps.operate ? <CanNot what="add candidates" /> : (
          <form action={createCandidateAction}><Grid>
            <F label="Name" name="name" required /><S label="Type" name="kind" options={['raw_material', 'packaging', 'supplement_manufacturer', 'private_label', 'contract_manufacturer', 'laboratory', 'warehouse', 'distributor', 'sourcing_partner']} />
            <S label="For opportunity" name="opportunityId" options={[['', '—'], ...d.opps.map((o) => [o.id, `${o.code} ${o.name}`] as [string, string])]} />
            <F label="Country" name="country" maxLength={2} /><F label="City" name="city" /><F label="Website" name="website" />
            <T label="Capabilities" name="capabilities" rows={2} /><F label="MOQ (as quoted or published)" name="moqNote" /><F label="Lead time (needs a source)" name="leadTimeNote" />
            <F label="Certifications claimed" name="certificationsClaimed" /><T label="Source links (one per line)" name="sourceUrls" rows={2} className="md:col-span-2" />
          </Grid><div className="border-t border-line px-5 py-4"><Button size="sm">Add candidate</Button></div></form>)}
      </Section>
    </>
  );
}

import { requireResearch, read } from '@/modules/research/context';
import { Button, Empty, PageHeader } from '@/components/ui';
import { Flash, Section, human, F, T, S, Grid, CanNot, Fictional, Status, KV , dt } from '@/components/research/ui';
import { avatarStatusAction, avatarToGrowthAction, createAvatarAction } from '../actions';

export const metadata = { title: 'Customer avatars' };
export default async function Avatars({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const d = await read(staff, async (tx) => ({
    rows: await tx`select a.*, o.code, o.name as opp from research.avatars a left join research.opportunities o on o.id = a.opportunity_id where a.brand_id = ${staff.brand.id} order by case a.status when 'validated' then 0 when 'hypothesis' then 1 else 2 end, a.name`,
    opps: await tx`select id, code, name from research.opportunities where brand_id = ${staff.brand.id} and stage <> 'rejected' order by code`,
  }));
  return (
    <>
      <PageHeader title="Customer avatars & positioning" description="Segment-level descriptions built from evidence. Every avatar starts as a hypothesis; it becomes validated only when someone records the evidence. Sensitive personal characteristics are never recorded. Only validated avatars without health-claim language can go to Marketing." />
      <Flash sp={sp} />
      {d.rows.length === 0 && <Section title="No avatars yet"><Empty title="Add one below" /></Section>}
      <div className="grid gap-6 lg:grid-cols-2">
        {d.rows.map((a) => (
          <Section key={a.id} title={a.name} description={<>{a.market} · {a.code ? `${a.code} ${a.opp}` : 'Not linked to an opportunity'} · <Status s={a.status} /> <Fictional on={a.is_fictional} /></>}>
            <div className="p-5">{[['Segment', a.segment], ['Problems', a.problems], ['Desired outcomes', a.desired_outcomes], ['Motivations', a.motivations], ['Objections', a.objections], ['Alternatives used today', a.alternatives], ['Trust requirements', a.trust_requirements],
              ['Their words', a.customer_language], ['Awareness', human(a.awareness_stage)], ['Price sensitivity', human(a.price_sensitivity)], ['Positioning', a.positioning], ['Value proposition', a.value_proposition], ['Evidence', a.evidence_note]].filter(([, v]) => v && v !== '—').map(([k, v]) => <KV key={k} k={k} v={v} />)}</div>
            <div className="flex flex-wrap gap-2 border-t border-line px-5 py-3">
              {staff.caps.approve && a.status !== 'validated' && <form action={avatarStatusAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="validated" /><Button size="sm" variant="outline" disabled={!a.evidence_note}>Mark validated</Button></form>}
              {staff.caps.approve && a.status !== 'rejected' && <form action={avatarStatusAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="rejected" /><Button size="sm" variant="ghost">Reject</Button></form>}
              {staff.caps.operate && a.status === 'validated' && (a.sent_to_growth_at ? <span className="text-xs text-muted">Sent to Marketing {new Date(a.sent_to_growth_at).toISOString().slice(0, 10)}</span> : <form action={avatarToGrowthAction}><input type="hidden" name="id" value={a.id} /><Button size="sm">Send to Marketing</Button></form>)}
            </div>
          </Section>))}
      </div>
      <Section id="new" title="New avatar (hypothesis)">
        {!staff.caps.operate ? <CanNot what="create avatars" /> : (
          <form action={createAvatarAction}><Grid>
            <F label="Name" name="name" required placeholder="e.g. Busy professional seeking a natural energy routine" /><S label="Opportunity" name="opportunityId" options={[['', '—'], ...d.opps.map((o) => [o.id, `${o.code} ${o.name}`] as [string, string])]} /><F label="Market" name="market" defaultValue="PK" maxLength={2} />
            <F label="Segment" name="segment" /><F label="Demographics (segment level only)" name="demographics" hint="No religion, ethnicity, health conditions, sexuality or politics" /><F label="Product SKU" name="productSku" />
            <T label="Problems" name="problems" rows={2} /><T label="Desired outcomes" name="desiredOutcomes" rows={2} /><T label="Motivations" name="motivations" rows={2} />
            <T label="Objections" name="objections" rows={2} /><T label="Alternatives used today" name="alternatives" rows={2} /><T label="Trust requirements" name="trustRequirements" rows={2} />
            <T label="Customer language (verbatim phrases from evidence)" name="customerLanguage" rows={2} /><S label="Awareness stage" name="awarenessStage" options={[['', '—'], 'unaware', 'problem_aware', 'solution_aware', 'product_aware', 'most_aware']} /><S label="Price sensitivity" name="priceSensitivity" options={[['', '—'], 'low', 'medium', 'high']} />
            <T label="Positioning" name="positioning" rows={2} /><T label="Value proposition" name="valueProposition" rows={2} /><T label="Evidence (what supports this)" name="evidenceNote" rows={2} />
          </Grid><div className="border-t border-line px-5 py-4"><Button size="sm">Save as hypothesis</Button></div></form>)}
      </Section>
    </>
  );
}

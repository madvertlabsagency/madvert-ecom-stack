import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { Button, Input, Label, Notice, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { createCompetitorAction, createResearchAction, researchStatusAction } from '../actions';

export const metadata = { title: 'Research & competitors' };
const KINDS = ['persona', 'problem', 'desired_outcome', 'motivation', 'objection', 'faq', 'customer_language', 'buying_trigger', 'alternative', 'trust_requirement', 'price_sensitivity'];
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export default async function Research({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const d = await read(staff, async (tx) => ({
    items: await tx`select * from growth.research_items where brand_id = ${staff.brand.id} order by kind, status = 'validated' desc, evidence_count desc`,
    comps: await tx`select *, observed_on::text as observed_on from growth.competitor_refs r where brand_id = ${staff.brand.id} order by r.observed_on desc`,
  }));
  const kinds = [...new Set(d.items.map((i) => i.kind as string))];
  return (
    <>
      <PageHeader title="Customer research & competitors" description="What customers want, fear and say, and what competitors show publicly. Personas and insights start as hypotheses until a person validates them with evidence (reviews, support tickets, interviews)." />
      <Flash sp={sp} />
      <div className="grid gap-6 lg:grid-cols-2">{kinds.map((k) => (
        <Section key={k} title={nice(k)}>
          <ul className="divide-y divide-line">{d.items.filter((i) => i.kind === k).map((i) => (
            <li key={i.id} className="px-5 py-2.5 text-sm"><Status s={i.status} /> <b>{i.title}</b> {i.product_sku && <span className="text-xs text-muted">{i.product_sku}</span>}
              {i.detail && <p className="text-xs text-muted">{i.detail}</p>}<p className="text-[11px] text-muted">{i.evidence_source ?? 'no evidence source'} · {i.evidence_count} mentions · {i.source}</p>
              <form action={researchStatusAction} className="mt-1 flex gap-1"><input type="hidden" name="id" value={i.id} />{i.status !== 'validated' && <Button size="sm" variant="outline" className="h-7" name="status" value="validated" disabled={!staff.caps.approve}>Validate</Button>}{i.status !== 'rejected' && <Button size="sm" variant="ghost" className="h-7" name="status" value="rejected" disabled={!staff.caps.approve}>Reject</Button>}</form></li>))}</ul>
        </Section>))}</div>
      <Section title="Add an insight" id="new">
        <form action={createResearchAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label>Type<Select name="kind">{KINDS.map((k) => <option key={k} value={k}>{nice(k)}</option>)}</Select></Label><Label className="md:col-span-2">Title<Input name="title" required /></Label><Label>Product SKU<Input name="productSku" /></Label>
          <Label className="md:col-span-4">Detail (customers' own words where possible, without names or contact details)<Textarea name="detail" className="min-h-16" /></Label>
          <Label className="md:col-span-2">Evidence source<Input name="evidenceSource" placeholder="Product reviews Oct–Nov, WhatsApp support" /></Label><Label>Mentions<Input name="evidenceCount" inputMode="numeric" /></Label><Label>Market<Input name="market" maxLength={2} /></Label>
          <div><Button disabled={!staff.caps.operate}>Add as hypothesis</Button></div>
        </form>
      </Section>
      <Section title="Competitor observations" description="Only what you saw publicly (ad library, website, marketplace). Sales, spend and results of competitors are unknown and never estimated here.">
        <Notice tone="info">Record the date and source of every observation. Do not copy competitor creatives or claims.</Notice>
        <Table><thead><tr><Th>Competitor</Th><Th>Product · price · offer</Th><Th>Messaging / positioning</Th><Th>Format</Th><Th>Seen</Th></tr></thead>
          <tbody>{d.comps.map((c) => <tr key={c.id}><Td><b>{c.competitor}</b>{c.website && <div className="text-[11px] text-muted">{c.website}</div>}</Td><Td className="text-xs">{[c.product, c.price, c.offer].filter(Boolean).join(' · ')}</Td><Td className="max-w-80 text-xs">{c.messaging}<div className="text-muted">{c.positioning}</div></Td><Td className="text-xs">{c.format}</Td><Td className="text-xs">{c.observed_on}<div className="text-muted">{c.source}</div></Td></tr>)}</tbody></Table>
        <form action={createCompetitorAction} className="grid gap-3 border-t border-line p-5 md:grid-cols-4">
          <Label>Competitor<Input name="competitor" required /></Label><Label>Website<Input name="website" /></Label><Label>Ad link<Input name="adUrl" /></Label><Label>Landing page<Input name="landingUrl" /></Label>
          <Label>Product<Input name="product" /></Label><Label>Price<Input name="price" /></Label><Label>Offer<Input name="offer" /></Label><Label>CTA<Input name="cta" /></Label>
          <Label className="md:col-span-2">Messaging<Input name="messaging" /></Label><Label>Positioning<Input name="positioning" /></Label><Label>Format<Input name="format" /></Label>
          <Label>Observed on<Input name="observedOn" type="date" required defaultValue={staff.today} /></Label><Label>Source<Input name="source" required placeholder="Meta Ad Library" /></Label><Label className="md:col-span-2">Notes<Input name="notes" /></Label>
          <div><Button disabled={!staff.caps.operate}>Save observation</Button></div>
        </form>
      </Section>
    </>
  );
}

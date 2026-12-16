import { requireResearch, read } from '@/modules/research/context';
import { themeLabel } from '@/modules/research/text';
import { Button, Empty, Input, PageHeader, Table, Td, Th, Notice } from '@/components/ui';
import { Flash, Section, human, Fictional, Status , dt } from '@/components/research/ui';
import { answerHandoffAction, decideImprovementAction } from '../actions';

export const metadata = { title: 'Improvements & handoffs' };
export default async function Improvements({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const d = await read(staff, async (tx) => ({
    imps: await tx`select * from research.improvements where brand_id = ${staff.brand.id} order by created_at desc`,
    hos: await tx`select * from research.handoffs where brand_id = ${staff.brand.id} order by (status = 'sent') desc, created_at desc limit 200`,
  }));
  return (
    <>
      <PageHeader title="Improvement intelligence & handoffs" description="Recurring customer observations become hypotheses that Supply investigates. They are never treated as confirmed manufacturing defects until the investigation says so." />
      <Flash sp={sp} />
      <Section title={`Improvements (${d.imps.length})`} description="Propose one from a theme on the Voice of customer page.">
        {d.imps.length === 0 ? <Empty title="No improvements proposed" /> : (
          <Table><thead><tr><Th>Code</Th><Th>Improvement</Th><Th>Theme</Th><Th>Evidence</Th><Th>Request</Th><Th>Status</Th><Th /></tr></thead><tbody>
            {d.imps.map((m) => <tr key={m.id}><Td className="text-xs">{m.code}</Td><Td><span className="font-semibold">{m.title}</span> <Fictional on={m.is_fictional} /><div className="max-w-md text-xs text-muted">{m.hypothesis}</div></Td>
              <Td className="text-xs">{m.theme ? themeLabel(m.theme) : '—'}{m.product_sku && <div className="text-muted">{m.product_sku}</div>}</Td>
              <Td className="text-xs"><a className="text-electric" href={`/research/voc?scope=internal&theme=${m.theme ?? ''}`}>{m.evidence_count} observations</a></Td><Td className="text-xs">{human(m.request_kind)}</Td><Td><Status s={m.status === 'sent' ? 'pending' : m.status} /><div className="text-[11px] text-muted">{human(m.status)}</div></Td>
              <Td className="whitespace-nowrap">{m.status === 'proposed' && <div className="flex gap-1">{staff.caps.approve && <form action={decideImprovementAction}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="decision" value="approve" /><Button size="sm">Approve & send to Supply</Button></form>}
                {staff.caps.operate && <form action={decideImprovementAction}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="decision" value="close" /><Button size="sm" variant="ghost">Close</Button></form>}</div>}
                {['sent', 'in_investigation'].includes(m.status) && staff.caps.operate && <div className="flex gap-1">{(['confirmed', 'not_confirmed'] as const).map((x) => <form key={x} action={decideImprovementAction}><input type="hidden" name="id" value={m.id} /><input type="hidden" name="decision" value={x} /><Button size="sm" variant="outline">Investigation: {human(x)}</Button></form>)}</div>}</Td></tr>)}
          </tbody></Table>)}
      </Section>
      <Section id="handoffs" title="Handoffs to other departments" description="Versioned contract research.handoffs.v1. Research writes the request; the receiving team records its answer here. Supplier transfers, Marketing briefs and research items are created through those departments' own functions.">
        <Notice tone="info">Supply and Marketing do not yet show these requests in their own screens; their teams answer them here. See docs/erp/INTEGRATION_CONTRACTS.md.</Notice>
        {d.hos.length === 0 ? <Empty title="No handoffs" /> : (
          <Table><thead><tr><Th>Sent</Th><Th>To</Th><Th>Kind</Th><Th>Title</Th><Th>Status</Th><Th>Answer</Th></tr></thead><tbody>
            {d.hos.map((h) => <tr key={h.id}><Td className="whitespace-nowrap text-xs">{new Date(h.created_at).toISOString().slice(0, 10)}</Td><Td className="text-xs">{human(h.target)}</Td><Td className="text-xs">{human(h.kind)}</Td>
              <Td className="max-w-md text-xs"><span className="font-semibold">{h.title}</span>{h.payload?.note && <div className="text-muted">{h.payload.note}</div>}</Td><Td><Status s={h.status === 'sent' ? 'pending' : h.status === 'declined' ? 'rejected' : 'done'} /><div className="text-[11px] text-muted">{human(h.status)}</div></Td>
              <Td>{h.status === 'sent' && staff.caps.operate ? (
                <form action={answerHandoffAction} className="flex gap-1"><input type="hidden" name="id" value={h.id} /><Input name="note" placeholder="Answer" className="h-8 w-40 text-xs" />
                  {(['accepted', 'declined', 'done'] as const).map((x) => <Button key={x} size="sm" variant="ghost" name="status" value={x}>{human(x)}</Button>)}</form>) : <span className="text-xs">{h.answer_note ?? ''}</span>}</Td></tr>)}
          </tbody></Table>)}
      </Section>
    </>
  );
}

import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { searchKnowledge } from '@/modules/growth/operations';
import { Button, Input, Label, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, Section } from '@/components/growth/ui';
import { addKnowledgeAction } from '../actions';

export const metadata = { title: 'Knowledge base' };
const KINDS = ['general_principle', 'founder_framework', 'sop', 'course_note', 'case_study', 'validated_learning'];
export default async function Knowledge({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const d = await read(staff, async (tx) => ({
    docs: await tx`select id, title, topic, kind, version, source_ref, length(body) as len, created_at from growth.knowledge_docs where brand_id = ${staff.brand.id} order by topic, title, version desc`,
    hits: sp.q && sp.q.length > 1 ? await searchKnowledge(tx, staff.brand.id, sp.q, 10) : [],
  }));
  return (
    <>
      <PageHeader title="Marketing knowledge base" description="Frameworks, SOPs, course notes and validated learnings that Madvert Intelligence can search and cite. Exact duplicates are refused; a changed document with the same title becomes a new version. Only add material you have the right to use." />
      <Flash sp={sp} />
      <form className="mb-4 flex gap-2"><Input name="q" defaultValue={sp.q ?? ''} placeholder="Search the knowledge base" className="max-w-md" /><Button variant="outline">Search</Button></form>
      {sp.q && <Section title={`Results for “${sp.q}”`}><ul className="divide-y divide-line">{d.hits.map((h) => <li key={h.id} className="px-5 py-3 text-sm"><b>{h.title}</b> <span className="text-xs text-muted">v{h.version} · {h.kind}</span><p className="text-xs text-muted">{String(h.snippet).split(/<\/?b>/).map((part, i) => (i % 2 ? <mark key={i} className="bg-electric/20">{part}</mark> : <span key={i}>{part}</span>))}</p></li>)}{d.hits.length === 0 && <li className="px-5 py-6 text-center text-xs text-muted">Nothing found.</li>}</ul></Section>}
      <Section title={`${d.docs.length} documents`}>
        <Table><thead><tr><Th>Title</Th><Th>Topic</Th><Th>Type</Th><Th className="text-right">Version</Th><Th className="text-right">Length</Th><Th>Source</Th></tr></thead>
          <tbody>{d.docs.map((k) => <tr key={k.id}><Td>{k.title}</Td><Td className="text-xs">{k.topic}</Td><Td className="text-xs">{String(k.kind).replace(/_/g, ' ')}</Td><Td className="text-right">{k.version}</Td><Td className="text-right text-xs">{Number(k.len).toLocaleString()} chars</Td><Td className="text-xs text-muted">{k.source_ref ?? '—'}</Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Add a document" id="new">
        <form action={addKnowledgeAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label className="md:col-span-2">Title<Input name="title" required /></Label><Label>Topic<Input name="topic" required placeholder="Creative testing" /></Label><Label>Type<Select name="kind">{KINDS.map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}</Select></Label>
          <Label className="md:col-span-4">Text (or upload a .md / .txt file below)<Textarea name="body" className="min-h-40" /></Label>
          <Label>File<input type="file" name="file" accept=".md,.txt,text/plain,text/markdown" className="text-sm" /></Label><Label className="md:col-span-2">Source / reference<Input name="sourceRef" /></Label>
          <div className="flex items-end"><Button disabled={!staff.caps.operate}>Add</Button></div>
        </form>
      </Section>
    </>
  );
}

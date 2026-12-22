import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { contentStatusAction, createContentAction } from '../actions';

export const metadata = { title: 'Content calendar' };
const ST = ['idea', 'scripting', 'production', 'scheduled', 'published', 'cancelled'];
export default async function Content({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const items = await read(staff, (tx) => tx`select id, channel, pillar, title, caption, publish_on::text, status from growth.content_items where brand_id = ${staff.brand.id} order by publish_on nulls last`);
  return (
    <>
      <PageHeader title="Organic content calendar" description="Planned posts, reels, blogs and emails. Publishing happens in each platform; this is the plan and its status." />
      <Flash sp={sp} />
      <Section title="Calendar">
        <Table><thead><tr><Th>Date</Th><Th>Channel</Th><Th>Title</Th><Th>Pillar</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>{items.map((c) => <tr key={c.id}><Td className="whitespace-nowrap">{c.publish_on ?? '—'}{c.publish_on && c.publish_on < staff.today && !['published', 'cancelled'].includes(c.status) && <div className="text-[11px] text-red-600">overdue</div>}</Td><Td>{c.channel}</Td><Td>{c.title}<div className="max-w-xl text-[11px] text-muted">{c.caption}</div></Td><Td className="text-xs">{c.pillar}</Td><Td><Status s={c.status} /></Td>
            <Td><form action={contentStatusAction} className="flex gap-1"><input type="hidden" name="id" value={c.id} /><Select name="status" defaultValue={c.status} className="h-8 w-32 text-xs">{ST.map((s) => <option key={s}>{s}</option>)}</Select><Button size="sm" variant="outline" disabled={!staff.caps.operate}>Save</Button></form></Td></tr>)}</tbody></Table>
      </Section>
      <Section title="Add" id="new">
        <form action={createContentAction} className="grid gap-3 p-5 md:grid-cols-5">
          <Label>Channel<Select name="channel">{['instagram', 'facebook', 'tiktok', 'youtube', 'blog', 'email', 'other'].map((c) => <option key={c}>{c}</option>)}</Select></Label>
          <Label className="md:col-span-2">Title<Input name="title" required /></Label><Label>Pillar<Input name="pillar" placeholder="Origin, Routine, Education" /></Label><Label>Publish on<Input name="publishOn" type="date" /></Label>
          <Label className="md:col-span-4">Caption / notes<Input name="caption" /></Label><div className="flex items-end"><Button disabled={!staff.caps.operate}>Add</Button></div>
        </form>
      </Section>
    </>
  );
}

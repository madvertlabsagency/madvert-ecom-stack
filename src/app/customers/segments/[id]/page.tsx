import { notFound } from 'next/navigation';
import { requireEngage, read } from '@/modules/engage/context';
import { loadFacts } from '@/modules/engage/queries';
import { GroupSchema, members, FIELDS, OPS, type Group, type Rule } from '@/modules/engage/segments';
import { Button, LinkButton, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, LifecycleBadge, Money, MoneyNotice, Num, Risk, Section, Status } from '@/components/engage/ui';
import { SegmentBuilder } from '../builder';
import { deleteSegmentAction } from '../../actions';

export const metadata = { title: 'Segment' };
function describe(g: Group): string {
  return g.rules.map((r) => ('match' in r ? `(${describe(r)})` : `${FIELDS[(r as Rule).field].label} ${OPS[(r as Rule).op]}${(r as Rule).value === undefined ? '' : ` ${(r as Rule).value}`}`)).join(g.match === 'all' ? ' AND ' : ' OR ');
}
export default async function Segment({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireEngage();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const r = await read(staff, async (tx) => {
    const [seg] = await tx`select * from engage.segments where id = ${id} and brand_id = ${staff.brand.id}`;
    if (!seg) return null;
    return { seg, facts: await loadFacts(tx, staff.brand.id, staff.today, staff.settings.rules) };
  });
  if (!r) notFound();
  const def = GroupSchema.parse(r.seg.definition);
  const m = members(r.facts, def, r.seg.marketing_channel);
  const rows = m.included.sort((a, b) => b.revenueMinor - a.revenueMinor);
  return (
    <>
      <PageHeader title={r.seg.name} description={<>{describe(def)}{r.seg.marketing_channel ? ` · only customers with ${r.seg.marketing_channel} marketing consent who are not suppressed` : ''}</>}
        actions={<><LinkButton href={`/customers/export/customers?format=csv&segment=${id}`} size="sm" variant="outline">Export CSV (no contact details)</LinkButton><LinkButton href="/customers/segments" size="sm" variant="outline">All segments</LinkButton></>} />
      <Flash sp={sp} />
      <MoneyNotice show={hide} />
      <p className="mb-4 text-sm"><b>{rows.length}</b> customers{r.seg.marketing_channel ? <> · {m.excludedNoConsent} more match but are excluded (no consent or opted out)</> : null}. Nothing is sent from here: campaigns and flows use your email/WhatsApp provider once connected and approved.</p>
      <Section title="Members">
        <Table><thead><tr><Th>Customer</Th><Th>Stage</Th><Th className="text-right">Orders</Th><Th className="text-right">Revenue</Th><Th className="text-right">Last order</Th><Th>Risk</Th><Th>Email</Th><Th>WhatsApp</Th></tr></thead>
          <tbody>{rows.slice(0, 300).map((c) => (
            <tr key={c.id}><Td><a className="font-semibold hover:text-electric" href={`/customers/profile/${c.id}`}>{c.name}</a><div className="text-[11px] text-muted">{c.code}</div></Td><Td><LifecycleBadge v={c.lifecycle} /></Td>
              <Td className="text-right"><Num v={c.validOrders} /></Td><Td className="text-right"><Money v={c.revenueMinor} cur={cur} hide={hide} /></Td><Td className="text-right text-xs">{c.daysSinceLastOrder === null ? '—' : `${c.daysSinceLastOrder} d`}</Td>
              <Td><Risk v={c.riskScore} /></Td><Td><Status s={c.suppressed.email ? 'withdrawn' : c.consent.email} /></Td><Td><Status s={c.suppressed.whatsapp ? 'withdrawn' : c.consent.whatsapp} /></Td></tr>
          ))}{rows.length === 0 && <tr><Td colSpan={8} className="py-8 text-center text-xs text-muted">No customers match.</Td></tr>}</tbody></Table>
        {rows.length > 300 && <p className="px-5 py-3 text-xs text-muted">Showing the top 300 by revenue; the export has everyone.</p>}
      </Section>
      {!r.seg.is_system && <>
        <Section title="Edit segment"><SegmentBuilder id={id} initial={def} name={r.seg.name} description={r.seg.description} channel={r.seg.marketing_channel} disabled={!staff.caps.operate} /></Section>
        <form action={deleteSegmentAction} className="mb-6"><input type="hidden" name="id" value={id} /><Button size="sm" variant="danger" disabled={!staff.caps.operate}>Delete segment</Button></form>
      </>}
    </>
  );
}

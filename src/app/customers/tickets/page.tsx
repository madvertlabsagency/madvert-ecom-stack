import { requireEngage, read } from '@/modules/engage/context';
import { CATEGORIES, SLA, supportMetrics, type TicketTimes } from '@/modules/engage/support';
import { Button, Input, Label, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, Num, Section, Status, Tile } from '@/components/engage/ui';
import { createTicketAction } from '../actions';

export const metadata = { title: 'Support tickets' };
const COLS = ['escalated', 'open', 'pending_customer', 'resolved'] as const;
export default async function Tickets({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const { tickets, team, customer } = await read(staff, async (tx) => ({
    tickets: await tx`select t.id, t.code, t.subject, t.category, t.priority, t.status, t.channel, t.created_at, t.due_at, t.first_response_at, t.resolved_at, t.csat, t.reopened_count, t.needs_approval, t.approval_status,
                       c.code as customer_code, c.display_name as customer_name, p.email as assignee
                  from engage.tickets t left join engage.customers c on c.id = t.customer_id left join core.profiles p on p.id = t.assignee_id
                 where t.brand_id = ${staff.brand.id} and (t.status not in ('resolved', 'closed') or t.resolved_at > now() - interval '30 days')
                   and (${sp.customer ?? null}::uuid is null or t.customer_id = ${sp.customer ?? null}::uuid)
                 order by case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, t.created_at`,
    team: await tx`select distinct p.id, p.email from core.profiles p left join core.brand_members bm on bm.user_id = p.id and bm.brand_id = ${staff.brand.id}
                   left join core.organization_members om on om.user_id = p.id and om.organization_id = ${staff.brand.organization_id} where bm.user_id is not null or om.user_id is not null order by p.email`,
    customer: sp.customer && /^[0-9a-f-]{36}$/.test(sp.customer) ? (await tx`select id, code, display_name from engage.customers where id = ${sp.customer} and brand_id = ${staff.brand.id}`)[0] : null,
  }));
  const now = new Date();
  const m = supportMetrics(tickets as unknown as TicketTimes[], now);
  const overdue = (t: Record<string, any>) => t.due_at && new Date(t.due_at) < now && !['resolved', 'closed'].includes(t.status); // eslint-disable-line @typescript-eslint/no-explicit-any
  const filter = sp.status === 'overdue' ? tickets.filter(overdue) : sp.status ? tickets.filter((t) => t.status === sp.status) : tickets;
  return (
    <>
      <PageHeader title="Support tickets" description="A lightweight support desk. Replies are logged here and sent by the agent through the customer’s own channel; the ERP does not message customers. Refunds, replacements and compensation need approval and are booked by Finance." />
      <Flash sp={sp} />
      <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Open" value={<Num v={m.open} />} href="/customers/tickets?status=open" />
        <Tile label="Escalated" value={<Num v={m.escalated} />} tone={m.escalated ? 'bad' : undefined} href="/customers/tickets?status=escalated" />
        <Tile label="Overdue" value={<Num v={m.overdue} />} tone={m.overdue ? 'warn' : undefined} href="/customers/tickets?status=overdue" />
        <Tile label="Avg first response" value={m.avgFirstResponseH === null ? '—' : `${m.avgFirstResponseH} h`} hint={`${m.firstResponseBreaches} over target`} />
        <Tile label="Avg resolution" value={m.avgResolutionH === null ? '—' : `${m.avgResolutionH} h`} hint={`${m.reopened} reopened`} />
        <Tile label="CSAT" value={m.csatAvg === null ? '—' : `${m.csatAvg}/5`} hint={m.satisfiedShare === null ? undefined : `${Math.round(m.satisfiedShare * 100)}% rated 4–5`} />
      </div>
      {!sp.status && <div className="mb-6 grid gap-4 lg:grid-cols-4">{COLS.map((col) => { const xs = tickets.filter((t) => t.status === col); return (
        <div key={col} className="rounded-xl border border-line bg-canvas/60 p-2">
          <p className="mb-2 flex justify-between px-1 text-xs font-bold uppercase tracking-wide text-muted"><span>{col.replace('_', ' ')}</span><span>{xs.length}</span></p>
          <div className="space-y-2">{xs.slice(0, 25).map((t) => (
            <a key={t.id} href={`/customers/tickets/${t.id}`} className={`block rounded-lg border bg-surface p-3 text-sm hover:border-electric ${overdue(t) ? 'border-amber-400' : 'border-line'}`}>
              <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold text-muted">{t.code}</span><Status s={t.priority} /></div>
              <p className="mt-1 font-semibold leading-snug">{t.subject}</p>
              <p className="mt-1 text-[11px] text-muted">{CATEGORIES[t.category as keyof typeof CATEGORIES]} · {t.customer_name ?? 'no customer'}{t.assignee ? ` · ${t.assignee}` : ' · unassigned'}</p>
              {t.needs_approval && t.approval_status === 'pending' && <p className="mt-1 text-[11px] font-semibold text-amber-700">{t.needs_approval} awaiting approval</p>}
              {overdue(t) && <p className="mt-1 text-[11px] font-semibold text-amber-700">Past deadline</p>}
            </a>))}{xs.length === 0 && <p className="px-1 py-4 text-center text-[11px] text-muted">None</p>}</div>
        </div>); })}</div>}
      {sp.status && <Section title={`Tickets: ${sp.status.replace('_', ' ')}`} action={<a className="text-xs underline" href="/customers/tickets">Board</a>}>
        <Table><thead><tr><Th>Ticket</Th><Th>Customer</Th><Th>Category</Th><Th>Priority</Th><Th>Status</Th><Th>Due</Th></tr></thead>
          <tbody>{filter.map((t) => <tr key={t.id}><Td><a className="font-semibold hover:text-electric" href={`/customers/tickets/${t.id}`}>{t.code}</a> {t.subject}</Td><Td className="text-xs">{t.customer_name ?? '—'}</Td>
            <Td className="text-xs">{CATEGORIES[t.category as keyof typeof CATEGORIES]}</Td><Td><Status s={t.priority} /></Td><Td><Status s={t.status} /></Td><Td className="text-xs">{t.due_at ? new Date(t.due_at).toLocaleString('en-GB', { timeZone: staff.brand.timezone, dateStyle: 'short', timeStyle: 'short' }) : '—'}</Td></tr>)}
            {filter.length === 0 && <tr><Td colSpan={6} className="py-8 text-center text-xs text-muted">None.</Td></tr>}</tbody></Table>
      </Section>}

      <Section id="new" title="Open a ticket" description="Health, safety, contamination, legal or fraud wording in English, Urdu or Roman Urdu escalates the ticket to urgent automatically so a person reviews it before any reply.">
        <form action={createTicketAction} className="grid gap-3 p-5 md:grid-cols-3">
          {customer ? <div><Label>Customer</Label><input type="hidden" name="customerId" value={customer.id} /><p className="pt-2 text-sm font-semibold">{customer.display_name} ({customer.code})</p></div>
            : <div><Label hint="links the customer">Order number</Label><Input name="orderRef" placeholder="#1042" /></div>}
          <div className="md:col-span-2"><Label>Subject</Label><Input name="subject" required minLength={2} maxLength={200} /></div>
          <div><Label>Category</Label><Select name="category" defaultValue="general">{Object.entries(CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
          <div><Label>Priority</Label><Select name="priority" defaultValue="normal">{Object.keys(SLA).map((p) => <option key={p} value={p}>{p} (reply within {SLA[p as keyof typeof SLA].firstResponseH} h)</option>)}</Select></div>
          <div><Label>Channel</Label><Select name="channel" defaultValue="whatsapp"><option value="whatsapp">WhatsApp</option><option value="email">Email</option><option value="phone">Phone</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="web_chat">Website chat</option><option value="shopify">Shopify</option><option value="manual">Other</option></Select></div>
          <div className="md:col-span-3"><Label>Customer’s message</Label><Textarea name="message" required maxLength={5000} /></div>
          <div><Label hint="optional">Product SKU</Label><Input name="sku" /></div>
          <div><Label hint="optional">Evidence link (photo, video)</Label><Input name="evidence" type="url" /></div>
          <div><Label>Assign to</Label><Select name="assignee" defaultValue=""><option value="">Unassigned</option>{team.map((u) => <option key={u.id} value={u.id}>{u.email}</option>)}</Select></div>
          <div className="md:col-span-3"><Button disabled={!staff.caps.operate}>Open ticket</Button></div>
        </form>
      </Section>
    </>
  );
}

import { notFound } from 'next/navigation';
import { requireEngage, read } from '@/modules/engage/context';
import { CATEGORIES } from '@/modules/engage/support';
import { Button, Input, Label, Notice, PageHeader, Select, Textarea } from '@/components/ui';
import { Flash, KV, Section, Status } from '@/components/engage/ui';
import { ticketApprovalRequestAction, ticketAssignAction, ticketCsatAction, ticketDecideAction, ticketMessageAction, ticketStatusAction } from '../../actions';

export const metadata = { title: 'Ticket' };
export default async function Ticket({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params; const sp = await searchParams;
  const staff = await requireEngage();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const r = await read(staff, async (tx) => {
    const [t] = await tx`select t.*, c.code as customer_code, c.display_name as customer_name, o.order_number, d.order_ref as demo_ref, p.email as assignee_email, ap.email as approver_email
      from engage.tickets t left join engage.customers c on c.id = t.customer_id left join track.orders o on o.id = t.order_id left join engage.demo_orders d on d.id = t.demo_order_id
      left join core.profiles p on p.id = t.assignee_id left join core.profiles ap on ap.id = t.approved_by where t.id = ${id} and t.brand_id = ${staff.brand.id}`;
    if (!t) return null;
    const msgs = await tx`select m.*, p.email as author from engage.ticket_messages m left join core.profiles p on p.id = m.author_id where m.ticket_id = ${id} order by m.created_at`;
    const team = await tx`select distinct p.id, p.email from core.profiles p left join core.brand_members bm on bm.user_id = p.id and bm.brand_id = ${staff.brand.id}
                          left join core.organization_members om on om.user_id = p.id and om.organization_id = ${staff.brand.organization_id} where bm.user_id is not null or om.user_id is not null order by p.email`;
    const ship = t.order_id ? await tx`select courier_name, current_status, current_status_at, delivery_attempts from track.shipments where order_id = ${t.order_id} order by created_at desc limit 1` : [];
    return { t, msgs, team, ship: ship[0] ?? null };
  });
  if (!r) notFound();
  const { t, msgs } = r;
  const open = !['resolved', 'closed'].includes(t.status);
  const tz = staff.brand.timezone;
  const when = (d: Date | string) => new Date(d).toLocaleString('en-GB', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' });
  return (
    <>
      <PageHeader title={`${t.code}: ${t.subject}`} description={`${CATEGORIES[t.category as keyof typeof CATEGORIES]} · opened ${when(t.created_at)} via ${t.channel}`} />
      <Flash sp={sp} />
      {t.status === 'escalated' && <Notice tone="bad">Escalated: {t.escalation_reason ?? 'needs a person'}. Do not tell the customer the product is safe and do not give medical advice. Ask for the order number, batch details and photos, advise them to seek medical help if they feel unwell, and involve the founder or quality lead.</Notice>}
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Section title="Conversation" description="Inbound = from the customer, Reply = what the agent sent (logged; the ERP does not send it), Note = internal only.">
            <ul className="space-y-3 p-5">{msgs.map((m) => (
              <li key={m.id} className={`rounded-xl p-3 text-sm ${m.direction === 'inbound' ? 'mr-12 bg-canvas' : m.direction === 'outbound' ? 'ml-12 bg-sky-50 dark:bg-sky-950' : 'border border-dashed border-amber-300 bg-amber-50/50 dark:bg-amber-950/30'}`}>
                <p className="mb-1 text-[11px] font-semibold text-muted">{m.direction === 'inbound' ? 'Customer' : m.direction === 'outbound' ? `Reply · ${m.author ?? 'team'}` : `Internal note · ${m.author ?? 'system'}`} · {when(m.created_at)}</p>
                <p className="whitespace-pre-wrap">{m.body}</p>{m.evidence_url && <a className="text-xs underline" href={m.evidence_url} rel="noreferrer noopener" target="_blank">Evidence</a>}</li>
            ))}</ul>
            {staff.caps.operate && <form action={ticketMessageAction} className="space-y-2 border-t border-line p-5"><input type="hidden" name="id" value={id} />
              <Textarea name="body" required maxLength={5000} placeholder="Write the reply you sent, a new customer message, or an internal note" />
              <div className="flex flex-wrap items-end gap-2"><div><Label>Type</Label><Select name="direction" defaultValue="outbound"><option value="outbound">Reply I sent</option><option value="inbound">Customer message</option><option value="internal">Internal note</option></Select></div>
                <div className="flex-1"><Label hint="optional">Evidence link</Label><Input name="evidence" type="url" /></div><Button size="sm">Add</Button></div>
            </form>}
          </Section>
        </div>
        <div className="space-y-6">
          <Section title="Details">
            <div className="p-5">
              <KV k="Status" v={<Status s={t.status} />} /><KV k="Priority" v={<Status s={t.priority} />} />
              <KV k="Customer" v={t.customer_id ? <a className="underline" href={`/customers/profile/${t.customer_id}`}>{t.customer_name} ({t.customer_code})</a> : '—'} />
              <KV k="Order" v={t.order_number ?? t.demo_ref ?? '—'} />
              {r.ship && <KV k="Shipment" v={<>{r.ship.courier_name ?? 'courier'} · <Status s={r.ship.current_status} /></>} />}
              <KV k="Product" v={t.product_sku ?? '—'} />
              <KV k="Resolution due" v={t.due_at ? when(t.due_at) : '—'} />
              <KV k="First response" v={t.first_response_at ? when(t.first_response_at) : 'Not yet'} />
              <KV k="Resolved" v={t.resolved_at ? when(t.resolved_at) : '—'} />
              <KV k="Reopened" v={t.reopened_count} />
              {t.resolution_notes && <p className="pt-2 text-xs"><b>Resolution:</b> {t.resolution_notes}</p>}
            </div>
            {staff.caps.operate && <form action={ticketAssignAction} className="flex items-end gap-2 border-t border-line p-5"><input type="hidden" name="id" value={id} />
              <div className="flex-1"><Label>Assigned to</Label><Select name="assignee" defaultValue={t.assignee_id ?? ''}><option value="">Unassigned</option>{r.team.map((u) => <option key={u.id} value={u.id}>{u.email}</option>)}</Select></div><Button size="sm" variant="outline">Assign</Button></form>}
          </Section>
          {staff.caps.operate && <Section title="Status">
            <form action={ticketStatusAction} className="space-y-2 p-5"><input type="hidden" name="id" value={id} />
              <Select name="status" defaultValue={open ? 'resolved' : 'open'}><option value="open">Open</option><option value="pending_customer">Waiting for customer</option><option value="escalated">Escalate</option><option value="resolved">Resolved</option><option value="closed">Closed</option></Select>
              <Textarea name="notes" placeholder="Resolution notes (required to resolve)" maxLength={2000} defaultValue={t.resolution_notes ?? ''} />
              <Button size="sm">Update</Button>
              {t.category === 'safety_concern' && <p className="text-[11px] text-muted">Safety concerns can only be closed by a support lead, CRM manager or admin.</p>}
            </form>
          </Section>}
          <Section title="Refund, replacement or compensation" description="Needs a person with approval rights. Engage records the decision only; Finance books money in Madvert Profit and Shopify.">
            <div className="p-5 text-sm">
              {t.needs_approval ? <KV k={t.needs_approval} v={<><Status s={t.approval_status} />{t.approver_email ? <span className="block text-[10px] text-muted">{t.approver_email}</span> : null}</>} /> : <p className="text-xs text-muted">Nothing requested.</p>}
              {t.approval_status === 'pending' && staff.caps.approve && <div className="mt-3 flex gap-2">
                <form action={ticketDecideAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="decision" value="approve" /><Button size="sm">Approve</Button></form>
                <form action={ticketDecideAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="decision" value="reject" /><Button size="sm" variant="outline">Reject</Button></form></div>}
              {(!t.needs_approval || t.approval_status !== 'pending') && open && staff.caps.operate && <form action={ticketApprovalRequestAction} className="mt-3 flex gap-2"><input type="hidden" name="id" value={id} />
                <Select name="kind"><option value="refund">Refund</option><option value="replacement">Replacement</option><option value="compensation">Compensation</option></Select><Button size="sm" variant="outline">Request approval</Button></form>}
            </div>
          </Section>
          {!open && staff.caps.operate && <Section title="Customer satisfaction" description="Record the score the customer gave (1–5). Never ask only happy customers.">
            <form action={ticketCsatAction} className="flex gap-2 p-5"><input type="hidden" name="id" value={id} /><Select name="csat" defaultValue={t.csat ?? '5'}>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n}</option>)}</Select><Button size="sm" variant="outline">Save</Button></form>
          </Section>}
        </div>
      </div>
    </>
  );
}

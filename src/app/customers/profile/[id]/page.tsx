import { notFound } from 'next/navigation';
import { requireEngage, read } from '@/modules/engage/context';
import { profile } from '@/modules/engage/queries';
import { audit } from '@/core/audit';
import { Badge, Button, Input, Label, LinkButton, Notice, PageHeader, Select, Table, Td, Textarea, Th } from '@/components/ui';
import { Flash, KV, LifecycleBadge, Money, Num, Risk, Section, Status } from '@/components/engage/ui';
import { CATEGORIES } from '@/modules/engage/support';
import { addNoteAction, recordConsentAction, redactCustomerAction, updateCustomerAction } from '../../actions';

export const metadata = { title: 'Customer 360' };
const day = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
const LANG: Record<string, string> = { en: 'English', ur: 'Urdu', roman_ur: 'Roman Urdu', ar: 'Arabic', other: 'Other' };

export default async function Profile({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const staff = await requireEngage();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const cur = staff.settings.currency, hide = !staff.caps.finance;
  const p = await read(staff, async (tx) => {
    const r = await profile(tx, staff.brand.id, id, staff.caps.contact);
    // Viewing full contact details is audited.
    if (r?.contact) await audit(tx, { brandId: staff.brand.id, actorUserId: staff.userId, action: 'engage.contact.viewed', entityType: 'customer', entityId: id });
    return r;
  });
  if (!p) notFound();
  const c = p.customer, s = p.stats;
  const consentOf = (ch: string) => p.suppressed.includes(ch) || p.suppressed.includes('all') ? 'withdrawn' : p.consent.find((x) => x.channel === ch)?.status ?? 'unknown';
  return (
    <>
      <PageHeader title={c.display_name} description={<>{c.code} · {c.acquisition_source}{c.is_wholesale ? ' · wholesale' : ''} · customer since {s?.first_order_at ? day(s.first_order_at) : new Date(c.created_at).toISOString().slice(0, 10)}</>}
        actions={<><LinkButton href={`/customers/tickets?customer=${id}#new`} size="sm" variant="outline">New ticket</LinkButton><LinkButton href="/customers/list" size="sm" variant="outline">All customers</LinkButton></>} />
      <Flash sp={sp} />
      {c.status === 'merged' && <Notice tone="info">This record was merged into <a className="font-semibold underline" href={`/customers/profile/${c.merged_into}`}>{c.merged_into_code}</a>.</Notice>}
      {c.status === 'redacted' && <Notice tone="info">Personal data for this customer was erased on {new Date(c.redacted_at).toISOString().slice(0, 10)}. They stay on the suppression list.</Notice>}
      {p.candidates.length > 0 && <Notice tone="warn">Possible duplicate: {p.candidates.map((m) => <span key={m.id}><a className="font-semibold underline" href={`/customers/profile/${m.other_id}`}>{m.other_code}</a> ({m.reason}) </span>)} · <a className="underline" href="/customers/duplicates">Review</a></Notice>}

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        {[['Stage', <LifecycleBadge key="l" v={s?.lifecycle} />], ['Orders', <Num key="o" v={s?.valid_orders ?? 0} />], ['Lifetime revenue', <Money key="r" v={s?.revenue_minor} cur={cur} hide={hide} />],
          ['Delivered / RTO', <span key="d">{s?.delivered ?? 0} / {s?.rto ?? 0}</span>], ['Usual gap', s?.avg_interval_days ? `${Math.round(Number(s.avg_interval_days))} days` : '—'],
          ['Next order expected', s?.expected_next_on ? day(s.expected_next_on) : '—'], ['Churn risk', <Risk key="k" v={s?.risk_score} />]].map(([k, v]) => (
          <div key={String(k)} className="rounded-xl border border-line bg-surface p-3"><p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{k}</p><p className="mt-1 text-base font-extrabold">{v}</p></div>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Section title="Timeline" description="Orders, deliveries, tickets, consent changes and notes, newest first.">
            <ol className="relative ml-6 border-l border-line py-3">{p.timeline.slice(0, 60).map((t, i) => (
              <li key={i} className="mb-3 ml-4 text-sm"><span className={`absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-surface ${t.kind === 'order' ? 'bg-electric' : t.kind === 'delivery' ? 'bg-emerald-500' : t.kind === 'ticket' ? 'bg-amber-500' : t.kind === 'consent' ? 'bg-fuchsia-500' : 'bg-slate-400'}`} />
                <span className="mr-2 text-xs tabular-nums text-muted">{t.at}</span>{t.href ? <a className="hover:text-electric" href={t.href}>{t.text}</a> : t.text}</li>
            ))}{p.timeline.length === 0 && <li className="ml-4 py-4 text-xs text-muted">Nothing yet.</li>}</ol>
          </Section>
          <Section title="Orders" description={p.orders[0]?.source === 'track' ? 'From Madvert Track (Shopify). Refund amounts are not stored by Track yet.' : 'Demo orders (fictional).'}>
            <Table><thead><tr><Th>Order</Th><Th>Date</Th><Th>Items</Th><Th>Status</Th><Th className="text-right">Total</Th><Th className="text-right">Refunded</Th></tr></thead>
              <tbody>{[...p.orders].reverse().map((o) => (
                <tr key={o.id}><Td className="font-semibold">{o.ref}</Td><Td className="text-xs">{o.day}</Td><Td className="text-xs">{o.lines.map((l) => `${l.qty}× ${l.title}`).join(', ') || '—'}</Td>
                  <Td><Status s={o.status} />{o.isCod ? <span className="ml-1 text-[10px] text-muted">COD</span> : null}</Td>
                  <Td className="text-right"><Money v={o.totalMinor} cur={cur} hide={hide} /></Td><Td className="text-right">{o.refundMinor ? <Money v={o.refundMinor} cur={cur} hide={hide} /> : '—'}</Td></tr>
              ))}{p.orders.length === 0 && <tr><Td colSpan={6} className="py-6 text-center text-xs text-muted">No orders.</Td></tr>}</tbody></Table>
          </Section>
          {p.shipments.length > 0 && <Section title="Deliveries" description="Shipment status from Madvert Track.">
            <Table><thead><tr><Th>Order</Th><Th>Courier</Th><Th>Status</Th><Th>Updated</Th><Th className="text-right">Attempts</Th></tr></thead>
              <tbody>{p.shipments.map((x) => <tr key={x.id}><Td>{x.order_number}</Td><Td>{x.courier_name ?? '—'}</Td><Td><Status s={x.current_status} /></Td><Td className="text-xs">{new Date(x.current_status_at).toISOString().slice(0, 10)}</Td><Td className="text-right">{x.delivery_attempts}</Td></tr>)}</tbody></Table>
          </Section>}
          <Section title="Support tickets" action={<LinkButton href={`/customers/tickets?customer=${id}#new`} size="sm" variant="outline">New ticket</LinkButton>}>
            <Table><thead><tr><Th>Ticket</Th><Th>Category</Th><Th>Status</Th><Th>Opened</Th><Th>CSAT</Th></tr></thead>
              <tbody>{p.tickets.map((t) => <tr key={t.id}><Td><a className="font-semibold hover:text-electric" href={`/customers/tickets/${t.id}`}>{t.code}</a> {t.subject}</Td><Td className="text-xs">{CATEGORIES[t.category as keyof typeof CATEGORIES]}</Td><Td><Status s={t.status} /></Td>
                <Td className="text-xs">{new Date(t.created_at).toISOString().slice(0, 10)}</Td><Td>{t.csat ?? '—'}</Td></tr>)}
                {p.tickets.length === 0 && <tr><Td colSpan={5} className="py-6 text-center text-xs text-muted">No tickets.</Td></tr>}</tbody></Table>
          </Section>
          <Section title="Notes" description="Internal only. Never shown to the customer. Do not record health information.">
            <ul className="divide-y divide-line">{p.notes.map((n) => <li key={n.id} className="px-5 py-3 text-sm"><p>{n.body}</p><p className="mt-1 text-[11px] text-muted">{n.author ?? 'system'} · {new Date(n.created_at).toLocaleString('en-GB', { timeZone: staff.brand.timezone })}</p></li>)}</ul>
            {c.status === 'active' && <form action={addNoteAction} className="flex gap-2 border-t border-line p-4"><input type="hidden" name="id" value={id} /><Input name="body" required maxLength={2000} placeholder="Add a note" /><Button size="sm" disabled={!staff.caps.operate}>Add</Button></form>}
          </Section>
        </div>

        <div className="space-y-6">
          <Section title="Profile">
            <div className="p-5">
              <KV k="Email" v={p.contact ? (p.contact.email ?? '—') : (c.email_masked ?? '—')} />
              <KV k="Phone" v={p.contact ? (p.contact.phone ?? '—') : (c.phone_last4 ? `•••• ${c.phone_last4}` : '—')} />
              {!staff.caps.contact && <p className="py-1 text-[11px] text-muted">Full contact details are hidden for your role.</p>}
              <KV k="Language" v={LANG[c.preferred_language] ?? 'Not known'} />
              <KV k="Location" v={[c.city, c.province, c.country].filter(Boolean).join(', ') || '—'} />
              <KV k="RFM" v={s?.rfm_segment ? `${s.rfm_segment} (R${s.r_score} F${s.f_score} M${s.m_score})` : '—'} />
              <KV k="Products bought" v={(s?.skus ?? []).join(', ') || '—'} />
              <KV k="Identity keys" v={p.identities.map((i) => i.kind.replace('_hash', '').replace('shopify_customer_id', 'Shopify id')).join(', ') || '—'} />
              <div className="pt-2">{(c.tags ?? []).map((t: string) => <Badge key={t} className="mr-1">{t}</Badge>)}</div>
              {(s?.risk_reasons ?? []).length > 0 && <div className="mt-3 rounded-lg bg-canvas p-3 text-xs"><p className="font-semibold">Why this risk score</p><ul className="ml-4 list-disc">{s!.risk_reasons.map((r: string) => <li key={r}>{r}</li>)}</ul></div>}
            </div>
            {c.status === 'active' && staff.caps.operate && <details className="border-t border-line px-5 py-3"><summary className="cursor-pointer text-xs font-semibold">Edit</summary>
              <form action={updateCustomerAction} className="mt-3 space-y-2"><input type="hidden" name="id" value={id} />
                <div><Label>Name</Label><Input name="name" defaultValue={c.display_name} required /></div>
                <div><Label>Language</Label><Select name="language" defaultValue={c.preferred_language ?? ''}><option value="">Not known</option>{Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
                <div><Label>City</Label><Input name="city" defaultValue={c.city ?? ''} /></div>
                <div><Label hint="comma separated">Tags</Label><Input name="tags" defaultValue={(c.tags ?? []).join(', ')} /></div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="wholesale" defaultChecked={c.is_wholesale} /> Wholesale</label>
                <Button size="sm">Save</Button></form></details>}
          </Section>

          <Section title="Marketing consent" description="Latest record per channel. Transactional messages (order and delivery updates) do not need marketing consent; promotions do.">
            <div className="p-5">{['email', 'whatsapp', 'sms'].map((ch) => { const x = p.consent.find((y) => y.channel === ch); return (
              <KV key={ch} k={ch === 'whatsapp' ? 'WhatsApp' : ch.toUpperCase() === 'SMS' ? 'SMS' : 'Email'} v={<span className="text-right"><Status s={consentOf(ch)} />{x && <span className="block text-[10px] font-normal text-muted">{x.source} · {new Date(x.recorded_at).toISOString().slice(0, 10)}{x.evidence ? ` · ${x.evidence}` : ''}</span>}</span>} />); })}
              {p.suppressed.length > 0 && <p className="pt-2 text-xs text-muted">Suppressed for: {p.suppressed.join(', ')}. Suppression always wins over consent.</p>}
            </div>
            {c.status === 'active' && staff.caps.operate && <form action={recordConsentAction} className="space-y-2 border-t border-line p-5"><input type="hidden" name="id" value={id} />
              <div className="grid grid-cols-2 gap-2"><div><Label>Channel</Label><Select name="channel"><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option></Select></div>
                <div><Label>Status</Label><Select name="status"><option value="withdrawn">Withdrawn (opt-out)</option><option value="granted">Granted</option><option value="denied">Denied</option></Select></div></div>
              <div><Label>Source</Label><Select name="source"><option value="customer_request">Customer asked</option><option value="staff">Staff record</option><option value="import">Import</option></Select></div>
              <div><Label hint="required">Evidence</Label><Input name="evidence" required minLength={3} maxLength={300} placeholder="e.g. WhatsApp message 12 Dec, ticket TK-0012" /></div>
              <Button size="sm">Record</Button></form>}
          </Section>

          {staff.caps.configure && c.status === 'active' && <Section title="Erase personal data" description="For a verified erasure request. Removes contact details, name, notes and message text; keeps anonymous order links for reporting and keeps the person suppressed from marketing. Orders in Shopify and Track follow their own retention.">
            <form action={redactCustomerAction} className="flex gap-2 p-5"><input type="hidden" name="id" value={id} /><Input name="confirm" placeholder="Type ERASE" /><Button size="sm" variant="danger">Erase</Button></form>
          </Section>}
        </div>
      </div>
    </>
  );
}

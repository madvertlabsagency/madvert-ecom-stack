import { requireEngage, read } from '@/modules/engage/context';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Help, KV, Num, Section, Status } from '@/components/engage/ui';
import { addSuppressionAction, removeSuppressionAction } from '../actions';

export const metadata = { title: 'Consent & opt-outs' };
export default async function Consent({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const r = await read(staff, async (tx) => ({
    summary: await tx`select c.channel, c.status, count(*)::int as n from engage.consent_current c join engage.customers cu on cu.id = c.customer_id and cu.status = 'active' where c.brand_id = ${staff.brand.id} group by 1, 2`,
    total: Number((await tx`select count(*)::int as n from engage.customers where brand_id = ${staff.brand.id} and status = 'active'`)[0]!.n),
    supp: await tx`select s.id, s.channel, s.reason, s.note, s.created_at, c.code, c.id as customer_id from engage.suppressions s left join engage.customers c on c.id = s.customer_id where s.brand_id = ${staff.brand.id} order by s.created_at desc limit 200`,
    recent: await tx`select e.channel, e.status, e.source, e.evidence, e.recorded_at, c.code, c.id from engage.consent_events e join engage.customers c on c.id = e.customer_id where e.brand_id = ${staff.brand.id} and e.source <> 'demo' order by e.recorded_at desc limit 50`,
    privacy: await tx`select kind, source, status, affected_customers, created_at from engage.privacy_requests where brand_id = ${staff.brand.id} order by created_at desc limit 50`,
  }));
  const n = (ch: string, st: string) => r.summary.find((x) => x.channel === ch && x.status === st)?.n ?? 0;
  return (
    <>
      <PageHeader title="Consent & opt-outs" description="Who agreed to promotional messages, through which channel, with what evidence. The ledger is append-only. A suppression always wins over consent." />
      <Flash sp={sp} />
      <div className="grid gap-6 lg:grid-cols-3">
        {['email', 'whatsapp', 'sms'].map((ch) => (
          <Section key={ch} title={ch === 'whatsapp' ? 'WhatsApp marketing' : ch === 'sms' ? 'SMS marketing' : 'Email marketing'}>
            <div className="p-5"><KV k="Granted" v={<Num v={n(ch, 'granted')} />} /><KV k="Denied" v={<Num v={n(ch, 'denied')} />} /><KV k="Withdrawn" v={<Num v={n(ch, 'withdrawn')} />} />
              <KV k="No record (treated as no consent)" v={<Num v={r.total - n(ch, 'granted') - n(ch, 'denied') - n(ch, 'withdrawn')} />} /></div>
          </Section>))}
      </div>
      <Section title="Suppression list" description="Hashed email addresses and phone numbers that must never receive promotional messages: opt-outs, bounces, complaints, legal requests and erasures. Raw addresses are not stored here.">
        <Table><thead><tr><Th>Channel</Th><Th>Reason</Th><Th>Customer</Th><Th>Note</Th><Th>Added</Th><Th /></tr></thead>
          <tbody>{r.supp.map((s) => <tr key={s.id}><Td><Status s={s.channel} /></Td><Td>{s.reason.replace('_', ' ')}</Td><Td>{s.customer_id ? <a className="underline" href={`/customers/profile/${s.customer_id}`}>{s.code}</a> : 'not linked'}</Td><Td className="text-xs">{s.note ?? '—'}</Td>
            <Td className="text-xs">{new Date(s.created_at).toISOString().slice(0, 10)}</Td>
            <Td>{s.reason !== 'redacted' && staff.caps.approve && <form action={removeSuppressionAction}><input type="hidden" name="id" value={s.id} /><Button size="sm" variant="ghost">Remove</Button></form>}</Td></tr>)}
            {r.supp.length === 0 && <tr><Td colSpan={6} className="py-8 text-center text-xs text-muted">Nobody suppressed yet.</Td></tr>}</tbody></Table>
        {staff.caps.operate && <form action={addSuppressionAction} className="flex flex-wrap items-end gap-2 border-t border-line p-5">
          <div><Label>Channel</Label><Select name="channel"><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="sms">SMS</option><option value="all">All channels</option></Select></div>
          <div className="min-w-56 flex-1"><Label>Email or phone</Label><Input name="value" required placeholder="name@example.com or +92 3xx xxxxxxx" /></div>
          <div><Label>Reason</Label><Select name="reason"><option value="opt_out">Opt-out</option><option value="complaint">Complaint</option><option value="bounce">Bounce</option><option value="legal">Legal request</option><option value="staff">Staff decision</option></Select></div>
          <div><Label hint="optional">Note</Label><Input name="note" maxLength={200} /></div><Button size="sm">Suppress</Button></form>}
      </Section>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Recent consent changes" description="Excludes demo seed records.">
          <Table><thead><tr><Th>Customer</Th><Th>Channel</Th><Th>Status</Th><Th>Source and evidence</Th><Th>When</Th></tr></thead>
            <tbody>{r.recent.map((e, i) => <tr key={i}><Td><a className="underline" href={`/customers/profile/${e.id}`}>{e.code}</a></Td><Td>{e.channel}</Td><Td><Status s={e.status} /></Td><Td className="text-xs">{e.source}{e.evidence ? ` · ${e.evidence}` : ''}</Td><Td className="text-xs">{new Date(e.recorded_at).toISOString().slice(0, 10)}</Td></tr>)}
              {r.recent.length === 0 && <tr><Td colSpan={5} className="py-8 text-center text-xs text-muted">No changes yet.</Td></tr>}</tbody></Table>
        </Section>
        <Section title="Privacy requests" description="Shopify customers/data_request and customers/redact webhooks, and erasures done by staff. Redactions are applied automatically; data requests need a person to compile the export from the customer profile.">
          <Table><thead><tr><Th>Kind</Th><Th>Source</Th><Th>Status</Th><Th className="text-right">Customers</Th><Th>Received</Th></tr></thead>
            <tbody>{r.privacy.map((p, i) => <tr key={i}><Td>{p.kind.replace('_', ' ')}</Td><Td className="text-xs">{p.source.replace('_', ' ')}</Td><Td><Status s={p.status} /></Td><Td className="text-right">{p.affected_customers}</Td><Td className="text-xs">{new Date(p.created_at).toISOString().slice(0, 10)}</Td></tr>)}
              {r.privacy.length === 0 && <tr><Td colSpan={5} className="py-8 text-center text-xs text-muted">None received.</Td></tr>}</tbody></Table>
        </Section>
      </div>
      <Help>
        <p>Shopify’s email-marketing checkbox is imported from each order as email consent (source “shopify”), in time order. WhatsApp and SMS consent is recorded by staff with evidence, or by a provider once one is connected.</p>
        <p>Transactional messages about an order (confirmation, delivery updates) are handled by Madvert Track and do not need marketing consent. Promotional messages need consent and no suppression. External messaging is off until a provider, approved templates and a live test are verified.</p>
      </Help>
    </>
  );
}

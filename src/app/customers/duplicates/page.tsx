import { requireEngage, read } from '@/modules/engage/context';
import { Button, Input, Label, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/engage/ui';
import { dismissDuplicateAction, flagDuplicateAction, mergeAction } from '../actions';

export const metadata = { title: 'Duplicate review' };
export default async function Duplicates({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const rows = await read(staff, (tx) => tx`
    select m.id, m.reason, m.status, m.created_at, m.reviewed_at, a.id as a_id, a.code as a_code, a.display_name as a_name, a.acquisition_source as a_src, a.city as a_city, a.email_masked as a_email, a.phone_last4 as a_phone,
           b.id as b_id, b.code as b_code, b.display_name as b_name, b.acquisition_source as b_src, b.city as b_city, b.email_masked as b_email, b.phone_last4 as b_phone,
           (select count(*) from engage.order_links l where l.customer_id = a.id) + (select count(*) from engage.demo_orders d where d.customer_id = a.id) as a_orders,
           (select count(*) from engage.order_links l where l.customer_id = b.id) + (select count(*) from engage.demo_orders d where d.customer_id = b.id) as b_orders
      from engage.merge_candidates m join engage.customers a on a.id = m.a_id join engage.customers b on b.id = m.b_id
     where m.brand_id = ${staff.brand.id} order by m.status = 'pending' desc, m.created_at desc limit 200`);
  const side = (r: Record<string, unknown>, p: 'a' | 'b') => (
    <div><a className="font-semibold hover:text-electric" href={`/customers/profile/${r[`${p}_id`]}`}>{String(r[`${p}_name`])}</a> <span className="text-[11px] text-muted">{String(r[`${p}_code`])}</span>
      <div className="text-[11px] text-muted">{String(r[`${p}_src`])} · {String(r[`${p}_city`] ?? '—')} · {String(r[`${p}_email`] ?? 'no email')} · {r[`${p}_phone`] ? `•••• ${r[`${p}_phone`]}` : 'no phone'} · {String(r[`${p}_orders`])} orders</div></div>);
  return (
    <>
      <PageHeader title="Duplicate review" description="Pairs that share a Shopify customer id, email or phone number. A person decides; nothing is merged automatically, and similar names alone are never treated as the same person (families often share a phone)." />
      <Flash sp={sp} />
      <Section title="Possible duplicates">
        <Table><thead><tr><Th>Customer A</Th><Th>Customer B</Th><Th>Why</Th><Th>Status</Th><Th>Decision</Th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><Td>{side(r, 'a')}</Td><Td>{side(r, 'b')}</Td><Td className="text-xs">{r.reason}</Td><Td><Status s={r.status} /></Td>
              <Td>{r.status === 'pending' ? <div className="flex flex-col gap-1">
                <form action={mergeAction}><input type="hidden" name="survivor" value={r.a_id} /><input type="hidden" name="loser" value={r.b_id} /><Button size="sm" variant="outline" disabled={!staff.caps.approve}>Keep {r.a_code}, merge {r.b_code} into it</Button></form>
                <form action={mergeAction}><input type="hidden" name="survivor" value={r.b_id} /><input type="hidden" name="loser" value={r.a_id} /><Button size="sm" variant="outline" disabled={!staff.caps.approve}>Keep {r.b_code}, merge {r.a_code} into it</Button></form>
                <form action={dismissDuplicateAction}><input type="hidden" name="id" value={r.id} /><Button size="sm" variant="ghost" disabled={!staff.caps.approve}>Different people</Button></form>
              </div> : <span className="text-xs text-muted">{r.reviewed_at ? new Date(r.reviewed_at).toISOString().slice(0, 10) : ''}</span>}</Td></tr>
          ))}{rows.length === 0 && <tr><Td colSpan={5} className="py-8 text-center text-xs text-muted">No possible duplicates.</Td></tr>}</tbody></Table>
        {!staff.caps.approve && <p className="px-5 py-3 text-xs text-muted">Merging needs the CRM manager or support lead role, or owner/admin.</p>}
      </Section>
      <Section title="Flag a pair for review" description="If you know two records are the same person (for example a WhatsApp order and a Shopify account), send them here with a reason.">
        <form action={flagDuplicateAction} className="flex flex-wrap items-end gap-2 p-5">
          <div><Label>Customer code</Label><Input name="a" placeholder="CU-00012" required /></div><div><Label>Customer code</Label><Input name="b" placeholder="CU-00145" required /></div>
          <div className="min-w-64 flex-1"><Label>Reason</Label><Input name="reason" required maxLength={200} /></div><Button size="sm" disabled={!staff.caps.operate}>Send for review</Button>
        </form>
      </Section>
    </>
  );
}

import { asUser } from '@/core/db';
import { requireFinance } from '@/modules/profit/context';
import { Badge, Button, Empty, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section } from '@/components/profit/ui';
import { uploadReceipts } from './actions';

export const metadata = { title: 'Receipt inbox' };
const TONE: Record<string, 'ok' | 'warn' | 'neutral' | 'bad' | 'info'> = { posted: 'ok', needs_review: 'warn', uploaded: 'info', duplicate: 'neutral', failed: 'bad', processing: 'info', confirmed: 'info' };

export default async function Receipts({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireFinance();
  const [docs, [usage]] = await asUser(staff.userId, async (tx) => [
    await tx`select d.id, d.file_name, d.status, d.created_at, d.extraction, t.number from profit.documents d left join profit.transactions t on t.id = d.transaction_id where d.brand_id = ${staff.brand.id} order by d.created_at desc limit 200`,
    await tx`select coalesce(sum(cost_usd_micros), 0)::bigint as micros, count(*)::int as n from profit.ai_usage where brand_id = ${staff.brand.id} and created_at >= date_trunc('month', now())`,
  ] as const);
  return (
    <>
      <PageHeader title="Receipt inbox" description="Upload receipts, supplier invoices, bank screenshots or ad invoices. With AI switched on, details are read for you; you always review before anything is recorded." />
      <Flash sp={sp} />
      <Section title="Upload" description={staff.settings.ai_enabled ? `AI extraction is on. This month: ${usage!.n} extractions, about $${(Number(usage!.micros) / 1e6).toFixed(2)}.` : 'AI extraction is off (Accounts & periods). Files are stored and you enter the details yourself.'}>
        <form action={uploadReceipts} className="flex flex-wrap items-end gap-3 p-5">
          <input type="file" name="files" multiple accept="application/pdf,image/jpeg,image/png,image/webp" capture="environment" className="text-sm" required />
          <Button>Upload</Button>
          <p className="w-full text-xs text-muted">PDF, JPG, PNG or WebP, up to 10 MB each, 10 at a time. On a phone this opens the camera. The same file uploaded twice is detected and not processed again.</p>
        </form>
      </Section>
      <Section title="Documents">
        {docs.length === 0 ? <Empty title="No documents yet" /> : (
          <Table><thead><tr><Th>Uploaded</Th><Th>File</Th><Th>Vendor</Th><Th>Total</Th><Th>Status</Th><Th>Transaction</Th></tr></thead>
            <tbody>{docs.map((d) => (
              <tr key={d.id}><Td className="text-xs">{new Date(d.created_at).toLocaleString('en-GB', { timeZone: staff.brand.timezone })}</Td><Td><a className="text-electric" href={`/profit/receipts/${d.id}`}>{d.file_name}</a></Td>
                <Td>{d.extraction?.vendor_name ?? ''}</Td><Td>{d.extraction?.total ? `${d.extraction.currency ?? ''} ${d.extraction.total}` : ''}</Td><Td><Badge tone={TONE[d.status]}>{String(d.status).replace('_', ' ')}</Badge></Td><Td>{d.number ?? ''}</Td></tr>
            ))}</tbody></Table>
        )}
      </Section>
    </>
  );
}

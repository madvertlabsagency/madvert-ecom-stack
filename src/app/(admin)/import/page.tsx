import { requireBrand } from '@/core/auth';
import { SHIPMENT_CSV_HEADER } from '@/modules/track/csv';
import { STATUSES } from '@/modules/track/status';
import { Card, CardBody, CardHeader, PageHeader } from '@/components/ui';
import { importCsvAction } from '../shipments/actions';
import { ImportForm } from './form';

export const metadata = { title: 'Import CSV' };

export default async function ImportPage() {
  await requireBrand();
  return (
    <>
      <PageHeader title="Import shipments and tracking events" description="Fallback for couriers without API access. One row per tracking event; re-importing the same file does not create duplicates." />
      <Card className="mb-4"><CardHeader title="Upload" /><CardBody><ImportForm action={importCsvAction} /></CardBody></Card>
      <Card><CardHeader title="Format" /><CardBody className="grid gap-2 text-sm">
        <p>Header row (UTF-8, comma separated, up to 2,000 rows):</p>
        <pre className="overflow-x-auto rounded-lg bg-canvas p-3 text-xs">{SHIPMENT_CSV_HEADER}{'\n'}#1042,LE123456789,leopards,Delivered,2026-12-05T14:20:00+05:00,Received by customer,Lahore,2999,Lahore</pre>
        <p><b>status</b> is either a canonical code ({STATUSES.join(', ')}) or the courier&apos;s own wording. Courier wording is translated through the status mappings in Courier connections; wording with no mapping is stored as “unknown” and flagged for you to map. It is never guessed.</p>
        <p><b>occurred_at</b> is ISO-8601 with a time zone. <b>courier</b> is a provider code (manual, leopards, postex, trax, instaworld…) or name.</p>
      </CardBody></Card>
    </>
  );
}

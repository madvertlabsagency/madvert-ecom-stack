import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { STATUSES, STATUS_META } from '@/modules/track/status';
import { Button, Card, CardBody, Input, Label, PageHeader, Select } from '@/components/ui';
import { createShipment } from '../actions';

export const metadata = { title: 'New shipment' };

export default async function NewShipment() {
  const staff = await requireBrand();
  const providers = await asUser(staff.userId, (tx) => tx`select code, name, integration_status from track.courier_providers order by integration_status, name`);
  return (
    <>
      <PageHeader title="New shipment" description="Create a shipment by hand, e.g. for a courier without an API or an order placed outside Shopify. Email and phone are only stored to verify customer lookups and send authorized messages." />
      <Card className="max-w-3xl"><CardBody>
        <form action={createShipment} className="grid gap-4 md:grid-cols-2">
          <Label hint="Links to an existing order with this number, or creates a manual order.">Order number<Input name="order_number" placeholder="#1042" /></Label>
          <Label>Customer first name<Input name="first_name" /></Label>
          <Label>Customer email<Input name="email" type="email" /></Label>
          <Label>Customer phone<Input name="phone" placeholder="03xx xxxxxxx" /></Label>
          <Label>Destination city<Input name="city" /></Label>
          <Label>Courier<Select name="provider_code" defaultValue="manual">{providers.map((p) => <option key={p.code} value={p.code}>{p.name}{p.integration_status !== 'available' ? ' (manual updates)' : ''}</option>)}</Select></Label>
          <Label>Courier display name<Input name="courier_name" placeholder="e.g. Leopards Courier" /></Label>
          <Label>Tracking number<Input name="tracking_number" /></Label>
          <Label>Current status<Select name="status" defaultValue="confirmed">{STATUSES.filter((s) => s !== 'unknown').map((s) => <option key={s} value={s}>{STATUS_META[s].label}</option>)}</Select></Label>
          <Label hint="Leave empty for prepaid orders.">COD amount<Input name="cod_amount" inputMode="decimal" /></Label>
          <div className="md:col-span-2"><Button type="submit">Create shipment</Button></div>
        </form>
      </CardBody></Card>
    </>
  );
}

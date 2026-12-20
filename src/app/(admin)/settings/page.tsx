import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader } from '@/components/ui';
import { ConfirmButton } from '@/components/admin/client';
import { clearDemoData, loadDemoData, updateSettings } from '../brand-actions';

export const metadata = { title: 'Settings' };

export default async function Settings() {
  const staff = await requireBrand();
  const { ns, brand, demo } = await asUser(staff.userId, async (tx) => ({
    ns: (await tx`select *, quiet_hours_start::text as qs, quiet_hours_end::text as qe from track.notification_settings where brand_id = ${staff.brand.id}`)[0],
    brand: (await tx`select messaging_enabled from core.brands where id = ${staff.brand.id}`)[0]!,
    demo: Number((await tx`select count(*)::int n from track.shipments where brand_id = ${staff.brand.id} and is_demo`)[0]!.n),
  }));
  return (
    <>
      <PageHeader title="Settings" description="Messaging, quiet hours, demo data and data retention for this brand." />
      <Card className="mb-4"><CardHeader title="Customer messaging" />
        <CardBody>
          <Notice tone="warn">Turn external messaging on only after: email/WhatsApp credentials are set, WhatsApp templates are approved by Meta, consent rules are confirmed, and a test send succeeded. Until then every customer message is logged as skipped.</Notice>
          <form action={updateSettings} className="grid gap-3 md:grid-cols-3">
            <label className="flex items-center gap-2 text-sm font-semibold md:col-span-3"><input type="checkbox" name="messaging_enabled" defaultChecked={brand.messaging_enabled} /> External messaging enabled (email and WhatsApp)</label>
            <Label hint='e.g. "Earthly Elementals <orders@earthlyelementals.pk>" (domain verified in Resend)'>Sender<Input name="email_from" defaultValue={ns?.email_from ?? ''} /></Label>
            <Label>Reply-to<Input name="email_reply_to" defaultValue={ns?.email_reply_to ?? ''} /></Label>
            <div />
            <Label hint="Non-urgent messages wait until quiet hours end (brand time zone).">Quiet hours start<Input name="quiet_hours_start" type="time" defaultValue={ns?.qs?.slice(0, 5) ?? '21:00'} /></Label>
            <Label>Quiet hours end<Input name="quiet_hours_end" type="time" defaultValue={ns?.qe?.slice(0, 5) ?? '09:00'} /></Label>
            <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" name="skip_when_shopify_notifies" defaultChecked={ns?.skip_when_shopify_notifies ?? true} /> Skip emails Shopify already sends (confirmation, shipped, out for delivery, delivered)</label>
            <div className="md:col-span-3"><Button size="sm">Save</Button></div>
          </form>
        </CardBody></Card>
      <Card className="mb-4"><CardHeader title="Demo data" description="Clearly labelled sample shipments (order numbers DEMO-…) for training and testing. Never mixed into analytics, customer lookups or messages." />
        <CardBody className="flex flex-wrap gap-2">
          <form action={loadDemoData}><Button size="sm" variant="outline">Load demo data</Button></form>
          {demo > 0 && <form action={clearDemoData}><ConfirmButton message={`Confirm: delete ${demo} demo shipments`} className="h-8 rounded-lg border border-line px-3 text-xs font-semibold">Clear demo data ({demo})</ConfirmButton></form>}
        </CardBody></Card>
      <Card><CardHeader title="Data retention" /><CardBody className="text-sm text-muted">Customer email and phone (used only for verification hashes and messages) are cleared 120 days after all of an order&apos;s parcels reach a final status. Hashes needed for order lookup are kept. Rate-limit counters are removed after a day. Tracking links expire 120 days after final delivery. Runs every 15 minutes with the automation sweep.</CardBody></Card>
    </>
  );
}

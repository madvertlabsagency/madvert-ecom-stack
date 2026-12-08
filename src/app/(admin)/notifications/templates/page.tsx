import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { renderText, PLACEHOLDERS } from '@/modules/track/notifications/render';
import { Badge, Button, Card, CardBody, CardHeader, Empty, Input, Label, Notice, PageHeader, Textarea } from '@/components/ui';
import { saveTemplate, seedTemplates, testSend } from '../../engage-actions';

export const metadata = { title: 'Notification templates' };
const SAMPLE = { first_name: 'Ayesha', order_number: '#1042', tracking_url: 'https://earthlyelementals.pk/pages/tracking#t=example', status: 'Out for delivery',
  courier: 'Leopards Courier', tracking_number: 'LE123456789', estimated_delivery: 'awaiting courier confirmation', brand_name: 'Earthly Elementals', support_phone: '+92 300 0000000', support_email: 'support@example.com' };

export default async function Templates({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const rows = await asUser(staff.userId, (tx) => tx`select * from track.notification_templates where brand_id = ${staff.brand.id} order by event, channel`);
  return (
    <>
      <PageHeader title="Notification templates" description={<>Plain text with placeholders: {PLACEHOLDERS.map((p) => <code key={p} className="mr-1">{`{{${p}}}`}</code>)}. HTML is not allowed (it is escaped). WhatsApp needs a Meta-approved template; list its body parameters in order.</>} />
      {sp.ok && <Notice tone="ok">{sp.ok}</Notice>}{sp.err && <Notice tone="bad">{sp.err}</Notice>}
      {rows.length === 0 && <Card><Empty title="No templates yet"><form action={seedTemplates} className="mt-3"><Button size="sm">Create the 10 default templates (all disabled)</Button></form></Empty></Card>}
      <div className="grid gap-4 xl:grid-cols-2">
        {rows.map((t) => (
          <Card key={t.id}>
            <CardHeader title={`${String(t.event).replace(/_/g, ' ')} · ${t.channel}`} action={t.enabled ? <Badge tone="ok">Enabled</Badge> : <Badge>Disabled</Badge>} />
            <CardBody className="grid gap-3">
              <form action={saveTemplate} className="grid gap-2">
                <input type="hidden" name="id" value={t.id} />
                {t.channel !== 'whatsapp' && <Label>Subject / title<Input name="subject" defaultValue={t.subject ?? ''} /></Label>}
                <Label>{t.channel === 'whatsapp' ? 'Reference text (the approved template content is held by Meta)' : 'Body'}<Textarea name="body" defaultValue={t.body} rows={5} /></Label>
                {t.channel === 'whatsapp' && <div className="grid gap-2 md:grid-cols-3">
                  <Label>Approved template name<Input name="whatsapp_template_name" defaultValue={t.whatsapp_template_name ?? ''} /></Label>
                  <Label>Language<Input name="whatsapp_language" defaultValue={t.whatsapp_language ?? 'en'} /></Label>
                  <Label>Body parameters (in order)<Input name="whatsapp_params" defaultValue={(t.whatsapp_params as string[]).join(', ')} /></Label></div>}
                <div className="flex flex-wrap items-center gap-4 text-xs font-semibold">
                  <label className="flex items-center gap-1"><input type="checkbox" name="enabled" defaultChecked={t.enabled} /> Enabled</label>
                  <label className="flex items-center gap-1"><input type="checkbox" name="urgent" defaultChecked={t.urgent} /> Urgent (ignores quiet hours)</label>
                  <Button size="sm" variant="outline">Save</Button>
                </div>
              </form>
              <div className="rounded-lg bg-canvas p-3 text-xs"><p className="mb-1 font-semibold text-muted">Preview (sample data)</p>
                {t.subject && <p className="font-semibold">{renderText(t.subject, SAMPLE)}</p>}<p className="whitespace-pre-wrap">{renderText(t.body, SAMPLE)}</p></div>
              {t.channel !== 'staff' && <form action={testSend} className="flex gap-2"><input type="hidden" name="id" value={t.id} />
                <Input name="to" placeholder={t.channel === 'email' ? 'you@company.com' : '03xx xxxxxxx'} className="h-8" required /><Button size="sm" variant="outline">Test send</Button></form>}
            </CardBody>
          </Card>
        ))}
      </div>
    </>
  );
}

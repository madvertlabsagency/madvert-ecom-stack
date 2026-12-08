import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { draftTheme, publishedTheme } from '@/modules/track/theme';
import { Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Select, Textarea } from '@/components/ui';
import { TrackingPreview } from '@/components/admin/tracking-preview';
import { fmtDate } from '@/lib/utils';
import { saveTheme } from '../brand-actions';

export const metadata = { title: 'Tracking page designer' };

export default async function Designer() {
  const staff = await requireBrand();
  const { t, pub, meta } = await asUser(staff.userId, async (tx) => ({
    t: await draftTheme(tx, staff.brand.id), pub: await publishedTheme(tx, staff.brand.id),
    meta: (await tx`select published_at, updated_at from track.brand_themes where brand_id = ${staff.brand.id}`)[0],
  }));
  const dirty = JSON.stringify(t) !== JSON.stringify(pub);
  const check = (name: keyof typeof t, label: string) => <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" name={name} defaultChecked={Boolean(t[name])} /> {label}</label>;
  return (
    <>
      <PageHeader title="Tracking page designer" description="Settings for the customer tracking experience. Earthly Elementals renders it inside its Shopify theme, which already provides the logo, fonts, header and footer, so colours left empty inherit the storefront." />
      <Notice tone={dirty ? 'warn' : 'ok'}>{dirty ? 'You have unpublished draft changes.' : 'The draft matches the published version.'} Last published: {fmtDate(meta?.published_at, staff.brand.timezone)}.</Notice>
      <div className="grid gap-4 2xl:grid-cols-[minmax(0,1fr)_auto]">
        <Card>
          <CardHeader title="Draft" description="No HTML or scripts are accepted; every value is plain text, a colour, a choice or an https link." />
          <CardBody>
            <form action={saveTheme} className="grid gap-3 md:grid-cols-3">
              <Label>Logo URL (https)<Input name="logo_url" defaultValue={t.logo_url} /></Label>
              <Label>Favicon URL (https)<Input name="favicon_url" defaultValue={t.favicon_url} /></Label>
              <Label>Language<Select name="language" defaultValue={t.language}><option value="en">English</option><option value="ur">Urdu</option></Select></Label>
              <Label>Primary colour<Input name="primary_color" defaultValue={t.primary_color} placeholder="#7a5b2e (empty = storefront)" /></Label>
              <Label>Secondary colour<Input name="secondary_color" defaultValue={t.secondary_color} /></Label>
              <Label>Background colour<Input name="background_color" defaultValue={t.background_color} /></Label>
              <Label>Typography<Select name="font" defaultValue={t.font}><option value="storefront">Storefront fonts</option><option value="system">System sans</option><option value="serif">Serif</option></Select></Label>
              <Label>Header layout<Select name="header_layout" defaultValue={t.header_layout}><option value="storefront">Storefront header</option><option value="centered">Centered</option><option value="left">Left aligned</option></Select></Label>
              <Label>Progress tracker<Select name="progress_style" defaultValue={t.progress_style}><option value="steps">Steps</option><option value="bar">Bar</option></Select></Label>
              <Label>Support button label<Input name="support_label" defaultValue={t.support_label} /></Label>
              <Label>Storefront link label<Input name="storefront_link_label" defaultValue={t.storefront_link_label} /></Label>
              <Label>Recommendations title<Input name="recommendations_title" defaultValue={t.recommendations_title} /></Label>
              <Label>Promotional banner text<Input name="banner_text" defaultValue={t.banner_text} /></Label>
              <Label>Banner link (https or /path)<Input name="banner_url" defaultValue={t.banner_url} /></Label>
              <Label>Footer note<Input name="footer_note" defaultValue={t.footer_note} /></Label>
              <Label className="md:col-span-3">Delivery message (shown above the timeline)<Textarea name="delivery_message" defaultValue={t.delivery_message} rows={2} /></Label>
              <Label className="md:col-span-3">Exception message (failed attempt, address issue, return)<Textarea name="exception_message" defaultValue={t.exception_message} rows={2} /></Label>
              <div className="flex flex-wrap gap-4 md:col-span-3">{check('show_support', 'Support button')}{check('show_return_policy', 'Return policy link')}{check('show_recommendations', 'Product recommendations')}{check('show_powered_by', 'Powered by Madvert Track')}</div>
              <div className="flex gap-2 md:col-span-3"><Button size="sm" variant="outline" name="publish" value="0">Save draft</Button><Button size="sm" name="publish" value="1">Save and publish</Button></div>
            </form>
          </CardBody>
        </Card>
        <div className="grid content-start gap-4">
          <div><p className="mb-2 text-xs font-semibold text-muted">Desktop preview (draft)</p><TrackingPreview t={t} brand={{ name: staff.brand.name }} width={560} /></div>
          <div><p className="mb-2 text-xs font-semibold text-muted">Mobile preview (draft)</p><TrackingPreview t={t} brand={{ name: staff.brand.name }} width={360} /></div>
        </div>
      </div>
    </>
  );
}

import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { campaigns } from '@/modules/growth/engine';
import { Button, Input, Label, PageHeader, Select, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { CopyButton } from '@/components/admin/client';
import { trackingCheckAction, utmAction } from '../actions';

export const metadata = { title: 'Tracking & UTMs' };
const CHECKS: Record<string, [string, string]> = {
  meta_pixel: ['Meta Pixel', 'PageView, ViewContent, AddToCart, InitiateCheckout and Purchase fire on the right pages (Meta Pixel Helper / Events Manager test events).'],
  meta_capi: ['Meta Conversions API', 'Server events arrive in Events Manager; event match quality reviewed.'],
  purchase_dedup: ['Purchase deduplication', 'Browser and server Purchase events share an event_id, so Meta counts each order once.'],
  ga4_purchase: ['GA4 purchase event', 'purchase with transaction_id, value and currency; compare GA4 purchases with Shopify orders for a week.'],
  gads_conversion: ['Google Ads conversion', 'Purchase conversion action is primary, counts one per order and uses the order value.'],
  utm_coverage: ['UTM coverage', 'Every paid, email and influencer link carries utm_source, utm_medium and utm_campaign.'],
  currency: ['Currency', 'Events send the store currency (PKR) and the ad accounts report in a known currency.'],
  conversion_value: ['Conversion value', 'Purchase value = order total after discounts (state whether shipping and tax are included).'],
  consent: ['Consent', 'Tracking respects the consent banner; no personal data in URLs or event parameters.'],
  shopify_customer_events: ['Shopify customer events', 'Pixels run through Shopify Customer Events (not theme code), so checkout events are captured.'],
};
export default async function Tracking({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const d = await read(staff, async (tx) => ({
    checks: await tx`select key, status, evidence, checked_at from growth.tracking_checks where brand_id = ${staff.brand.id}`,
    links: await tx`select u.*, c.name as campaign from growth.utm_links u left join growth.campaigns c on c.id = u.campaign_id where u.brand_id = ${staff.brand.id} order by u.created_at desc limit 50`,
    camps: await campaigns(tx, staff.brand.id),
  }));
  return (
    <>
      <PageHeader title="Tracking health & UTM builder" description="Marketing decisions are only as good as the tracking. Each check is marked by a person with the evidence they saw; nothing here is assumed to work." />
      <Flash sp={sp} />
      <Section title="Tracking checklist">
        <Table><thead><tr><Th>Check</Th><Th>Status</Th><Th>Evidence</Th><Th>Update</Th></tr></thead>
          <tbody>{Object.entries(CHECKS).map(([k, [l, how]]) => { const c = d.checks.find((x) => x.key === k); return (
            <tr key={k}><Td className="max-w-72"><b>{l}</b><div className="text-[11px] text-muted">{how}</div></Td><Td><Status s={c?.status ?? 'not_checked'} /></Td><Td className="max-w-80 text-xs">{c?.evidence ?? '—'}{c?.checked_at && <div className="text-muted">{new Date(c.checked_at).toISOString().slice(0, 10)}</div>}</Td>
              <Td><form action={trackingCheckAction} className="grid gap-1"><input type="hidden" name="key" value={k} /><Select name="status" defaultValue={c?.status ?? 'not_checked'} className="h-8 text-xs">{['not_checked', 'passed', 'warning', 'failed', 'not_applicable'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</Select>
                <Input name="evidence" placeholder="What you checked and saw" className="h-8 text-xs" /><Button size="sm" variant="outline" disabled={!staff.caps.operate}>Save</Button></form></Td></tr>); })}</tbody></Table>
      </Section>
      <Section title="UTM builder" id="utm" description="Values are lower-cased and slugged. Links with emails, phone numbers or other personal data are refused, and only https links are accepted.">
        <form action={utmAction} className="grid gap-3 p-5 md:grid-cols-4">
          <Label className="md:col-span-2">Landing page (https)<Input name="baseUrl" type="url" required placeholder="https://yourstore.com/products/..." /></Label>
          <Label>Source<Select name="source">{['facebook', 'instagram', 'google', 'tiktok', 'email', 'whatsapp', 'influencer', 'youtube'].map((s) => <option key={s}>{s}</option>)}</Select></Label>
          <Label>Medium<Select name="medium">{['paid_social', 'cpc', 'email', 'influencer', 'organic_social', 'referral', 'sms'].map((s) => <option key={s}>{s}</option>)}</Select></Label>
          <Label>Campaign name<Input name="campaign" required placeholder="shilajit_resin_acquisition" /></Label><Label>Content (creative code)<Input name="content" placeholder="cr_0001" /></Label><Label>Term<Input name="term" /></Label>
          <Label>Link to campaign<Select name="campaignId"><option value="">—</option>{d.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Label>
          <div><Button disabled={!staff.caps.operate}>Build and save</Button></div>
        </form>
        <Table><thead><tr><Th>Link</Th><Th>Campaign</Th><Th /></tr></thead>
          <tbody>{d.links.map((u) => <tr key={u.id}><Td className="max-w-xl break-all font-mono text-[11px]">{u.full_url}</Td><Td className="text-xs">{u.campaign ?? '—'}</Td><Td><CopyButton value={u.full_url} /></Td></tr>)}</tbody></Table>
      </Section>
    </>
  );
}

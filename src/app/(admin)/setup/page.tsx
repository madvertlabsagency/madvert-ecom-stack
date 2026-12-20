import { requireStaff } from '@/core/auth';
import { asUser } from '@/core/db';
import { env } from '@/core/env';
import { Badge, Card, CardBody, CardHeader, LinkButton, PageHeader } from '@/components/ui';

export const metadata = { title: 'Setup wizard' };

export default async function Setup() {
  const staff = await requireStaff();
  const b = staff.brand;
  const e = env();
  const s = b ? await asUser(staff.userId, async (tx) => (await tx`
    select
      (select count(*) from core.organization_members where user_id = ${staff.userId})::int as orgs,
      (select tracking_page_url is not null and support_phone is not null from core.brands where id = ${b.id}) as assets,
      (select count(*) from core.stores where brand_id = ${b.id})::int as stores,
      (select count(*) from core.stores where brand_id = ${b.id} and status = 'verified')::int as verified,
      (select count(*) from core.stores where brand_id = ${b.id} and last_order_sync_at is not null)::int as imported,
      (select count(*) from track.courier_connections where brand_id = ${b.id} and provider_code <> 'manual')::int as couriers,
      (select count(*) from track.shipment_events e where e.brand_id = ${b.id} and e.source in ('courier_api', 'courier_webhook', 'shopify') and e.recorded_at > now() - interval '30 days')::int as synced,
      (select published_at is not null from track.brand_themes where brand_id = ${b.id}) as theme,
      (select count(*) from core.brand_domains where brand_id = ${b.id} and verified_at is not null and purpose <> 'myshopify')::int as domains,
      (select count(*) from track.notification_templates where brand_id = ${b.id} and enabled)::int as templates,
      (select count(*) from track.notification_logs where brand_id = ${b.id} and outcome = 'sent')::int as sent,
      (select count(*) from track.shipments where brand_id = ${b.id} and is_demo = false)::int as shipments,
      (select count(*) from track.automation_rules where brand_id = ${b.id} and enabled)::int as rules`)[0]!) : null;
  const steps: [string, boolean, string, string][] = [
    ['Create organization', (s?.orgs ?? 0) > 0 || staff.brands.length > 0, '/brands', 'A platform admin creates the organization.'],
    ['Create brand', Boolean(b), '/brands', 'Name, currency, time zone.'],
    ['Brand details and assets', Boolean(s?.assets), '/brands', 'Tracking page URL, support contacts, policy links, logo.'],
    ['Connect Shopify store', (s?.stores ?? 0) > 0, '/integrations/shopify', 'Add the .myshopify.com domain.'],
    ['Verify Shopify credentials', (s?.verified ?? 0) > 0, '/integrations/shopify', `Needs the Dev Dashboard app credentials${e.SHOPIFY_CLIENT_ID ? '' : ' (not set yet)'}. Verified only after a live API call succeeds.`],
    ['Import orders and fulfillments', (s?.imported ?? 0) > 0, '/integrations/shopify', 'Imports the authorized history (60 days without read_all_orders).'],
    ['Connect courier or aggregator', (s?.couriers ?? 0) > 0, '/integrations/couriers', 'Leopards, PostEx, Trax, Insta World await official API docs; generic webhook available now.'],
    ['Verify tracking synchronization', (s?.synced ?? 0) > 0, '/health', 'At least one real courier/Shopify event received in the last 30 days.'],
    ['Configure tracking page', Boolean(s?.theme), '/designer', 'Publish the designer settings; install the theme template on the storefront.'],
    ['Connect custom domain', (s?.domains ?? 0) > 0, '/brands', 'For Earthly Elementals: verify earthlyelementals.pk (the tracking page lives on the storefront).'],
    ['Configure notification channels', (s?.templates ?? 0) > 0, '/notifications/templates', 'Enable templates; set Resend / WhatsApp credentials.'],
    ['Test sample shipment', (s?.shipments ?? 0) > 0, '/shipments/new', 'Create a real test shipment and open its tracking link.'],
    ['Enable approved automations', (s?.rules ?? 0) > 0, '/automations', 'Review the 12 rules and thresholds.'],
  ];
  const done = steps.filter((x) => x[1]).length;
  return (
    <>
      <PageHeader title="Setup wizard" description={`${done} of ${steps.length} steps complete${b ? ` for ${b.name}` : ''}. A step is only marked complete from stored state (e.g. a connection is complete only after an authenticated API test).`} />
      <div className="mb-4 h-2 overflow-hidden rounded-full bg-line"><div className="h-2 bg-electric" style={{ width: `${(done / steps.length) * 100}%` }} /></div>
      <div className="grid gap-3 lg:grid-cols-2">
        {steps.map(([title, ok, href, hint], i) => (
          <Card key={title}><CardHeader title={`Step ${i + 1}: ${title}`} action={ok ? <Badge tone="ok">Complete</Badge> : <Badge tone="warn">To do</Badge>} />
            <CardBody className="flex items-center justify-between gap-3 text-sm"><span className="text-muted">{hint}</span><LinkButton size="sm" variant="outline" href={href}>Open</LinkButton></CardBody></Card>
        ))}
      </div>
    </>
  );
}

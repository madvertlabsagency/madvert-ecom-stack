import { ExternalLink } from 'lucide-react';
import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { Badge, Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader } from '@/components/ui';
import { fmtDate } from '@/lib/utils';
import type { KlaviyoAccount } from '@/modules/erp/connections';
import { connectInstaAction, connectKlaviyoAction, connectShopifyAction, disconnectAction } from './actions';

export const metadata = { title: 'Connections' };
export const maxDuration = 60;

const State = ({ status }: { status?: string }) => status === 'verified' ? <Badge tone="ok">Connected</Badge> : status === 'error' ? <Badge tone="bad">Needs attention</Badge> : <Badge tone="warn">Not connected</Badge>;
const Where = ({ href, children }: { href?: string; children: React.ReactNode }) => (
  <p className="rounded-lg bg-canvas p-3 text-xs leading-relaxed text-muted"><b className="text-ink">Where to find it: </b>{children} {href && <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-electric underline-offset-4 hover:underline">Open<ExternalLink aria-hidden className="size-3" /></a>}</p>
);
const Secret = (p: { name: string; label: string; placeholder?: string }) => <Label>{p.label}<Input name={p.name} type="password" autoComplete="off" spellCheck={false} placeholder={p.placeholder} required /></Label>;
const Facts = ({ rows }: { rows: [string, React.ReactNode][] }) => <dl className="grid gap-1.5 text-sm">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>)}</dl>;

/** A connected card shows facts and keeps the key form folded away; an unconnected one shows the form. */
function Service({ title, use, status, error, facts, disconnect, children }: { title: string; use: string; status?: string; error?: string | null; facts?: React.ReactNode; disconnect: string; children: React.ReactNode }) {
  const on = status === 'verified';
  return (
    <Card>
      <CardHeader title={title} description={use} action={<State status={status} />} />
      <CardBody className="grid gap-4">
        {error && <Notice tone="bad">{error}</Notice>}
        {on ? <>
          {facts}
          <details><summary className="cursor-pointer text-xs font-semibold text-muted">Replace the key or disconnect</summary>
            <div className="mt-3 grid gap-3">{children}<form action={disconnectAction}><input type="hidden" name="service" value={disconnect} /><Button size="sm" variant="ghost">Disconnect {title}</Button></form></div></details>
        </> : children}
      </CardBody>
    </Card>
  );
}

export default async function Connections({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireBrand();
  const tz = staff.brand.timezone;
  const { store, insta, klaviyo, orders, parcels } = await asUser(staff.userId, async (tx) => ({
    store: (await tx`select shop_domain, display_name, status, last_error, last_order_sync_at, granted_scopes from core.stores where brand_id = ${staff.brand.id} order by created_at limit 1`)[0],
    insta: (await tx`select status, last_error, last_checked_at, config from track.courier_connections where brand_id = ${staff.brand.id} and provider_code = 'instaworld' order by created_at limit 1`)[0],
    klaviyo: (await tx`select status, last_error, last_checked_at, config from core.integration_connections where brand_id = ${staff.brand.id} and provider = 'klaviyo'`)[0],
    orders: Number((await tx`select count(*)::int as n from track.orders where brand_id = ${staff.brand.id} and source = 'shopify' and not is_demo`)[0]!.n),
    parcels: Number((await tx`select count(*)::int as n from track.shipments where brand_id = ${staff.brand.id} and provider_code = 'instaworld' and not is_demo`)[0]!.n),
  }));
  const k = klaviyo?.config as KlaviyoAccount | undefined;
  const live = k?.flows?.filter((f) => f.status === 'live').length ?? 0;
  const missing = store?.status === 'verified' ? ['read_products', 'read_customers'].filter((s) => !(store.granted_scopes as string[]).includes(s)) : [];
  return (
    <>
      <PageHeader title="Connections" description={`Paste each key once for ${staff.brand.name} and every app uses it. A key is tested before it is saved, stored encrypted, and never shown again. These connections only read; they do not change your store, parcels or emails.`} />
      {sp.ok && <Notice tone="ok">{sp.ok}</Notice>}
      {sp.err && <Notice tone="bad">{sp.err}</Notice>}
      <div className="grid items-start gap-5 lg:grid-cols-2 2xl:grid-cols-3">
        <Service title="Shopify" use="Orders and customers for every app. Checked every 15 minutes." status={store?.status} error={store?.status === 'error' ? store.last_error : null} disconnect="shopify"
          facts={<>
            <Facts rows={[['Store', store?.display_name ?? store?.shop_domain], ['Orders here', orders], ['Last checked', fmtDate(store?.last_order_sync_at, tz)]]} />
            {missing.length > 0 && <p className="text-xs text-muted">The Shopify app has not been given {missing.join(' and ')}, so {missing.length > 1 ? 'product and customer IDs are' : missing[0] === 'read_products' ? 'product IDs are' : 'customer IDs are'} left out. Orders still import.</p>}
          </>}>
          <form action={connectShopifyAction} className="grid gap-3">
            <Label>Store address<Input name="shop" defaultValue={store?.shop_domain} placeholder="your-store.myshopify.com" required /></Label>
            <Secret name="client_id" label="Client ID" />
            <Secret name="client_secret" label="Client secret" />
            <Where href="https://dev.shopify.com/dashboard">Shopify Dev Dashboard, then Apps, your app, Settings, Credentials.</Where>
            <div><Button size="sm">Connect Shopify</Button></div>
          </form>
        </Service>
        <Service title="InstaWorld" use="Parcel status and tracking history from your courier portal." status={insta?.status} error={insta?.status === 'error' ? insta.last_error : null} disconnect="instaworld"
          facts={<Facts rows={[['Account', insta?.config?.account ?? 'InstaWorld'], ['Parcels linked to orders', parcels], ...(insta?.config?.last_unmatched ? [['Parcels without an order here', insta.config.last_unmatched] as [string, React.ReactNode]] : []), ['Last checked', fmtDate(insta?.last_checked_at, tz)]]} />}>
          <form action={connectInstaAction} className="grid gap-3">
            <Secret name="api_key" label="API key" placeholder="iw_…" />
            <Where>InstaWorld portal, then API Access, New API Key. It is shown only once.</Where>
            <div><Button size="sm">Connect InstaWorld</Button></div>
          </form>
        </Service>
        <Service title="Klaviyo" use="Your email account and which email flows are live." status={klaviyo?.status} error={klaviyo?.status === 'error' ? klaviyo.last_error : null} disconnect="klaviyo"
          facts={<>
            <Facts rows={[['Account', k?.organization], ['Flows live', k?.flows ? `${live} of ${k.flows.length}` : 'Key cannot read flows'], ['Read on', fmtDate(klaviyo?.last_checked_at, tz)]]} />
            {k?.flows && k.flows.length > 0 && <ul className="grid gap-1.5 border-t border-line pt-3 text-sm">{k.flows.map((f, i) => <li key={i} className="flex items-center justify-between gap-3"><span className="min-w-0 truncate">{f.name}</span><Badge tone={f.status === 'live' ? 'ok' : 'neutral'}>{f.status}</Badge></li>)}</ul>}
          </>}>
          <form action={connectKlaviyoAction} className="grid gap-3">
            <Secret name="api_key" label="Private API key" placeholder="pk_…" />
            <Where href="https://www.klaviyo.com/settings/account/api-keys">Klaviyo, then Settings, API keys, Create Private API Key. Choose Read-Only Key.</Where>
            <div><Button size="sm">Connect Klaviyo</Button></div>
          </form>
        </Service>
      </div>
      <p className="mt-6 text-sm text-muted">Meta ads connect inside <a className="font-semibold text-electric underline-offset-4 hover:underline" href="/marketing/integrations">Madvert Growth</a>. Shopify order import and courier rules are in <a className="font-semibold text-electric underline-offset-4 hover:underline" href="/integrations/shopify">Madvert Track</a>.</p>
    </>
  );
}

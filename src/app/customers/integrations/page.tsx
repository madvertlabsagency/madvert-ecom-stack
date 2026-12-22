import { requireEngage, read } from '@/modules/engage/context';
import { Button, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/engage/ui';
import { recalcAction, syncAction } from '../actions';

export const metadata = { title: 'Integrations & sync' };
export default async function Integrations({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireEngage();
  const r = await read(staff, async (tx) => ({
    store: (await tx`select shop_domain, status, verified_at from core.stores where brand_id = ${staff.brand.id} limit 1`)[0] ?? null,
    orders: Number((await tx`select count(*)::int as n from track.orders where brand_id = ${staff.brand.id} and not is_demo`)[0]!.n),
    linked: Number((await tx`select count(*)::int as n from engage.order_links where brand_id = ${staff.brand.id}`)[0]!.n),
    conns: await tx`select kind, label, status, verified_at, last_error from core.integration_connections where brand_id = ${staff.brand.id} and kind in ('email', 'whatsapp') order by kind`,
    growth: Boolean((await tx`select 1 from growth.settings where brand_id = ${staff.brand.id}`)[0]),
    profit: Boolean((await tx`select 1 from profit.brand_settings where brand_id = ${staff.brand.id}`)[0]),
    runs: await tx`select kind, status, started_at, finished_at, stats, error from engage.sync_runs where brand_id = ${staff.brand.id} order by started_at desc limit 10`,
  }));
  const demo = staff.settings.is_demo;
  const row = (name: string, status: string, detail: string) => <tr key={name}><Td className="font-semibold">{name}</Td><Td><Status s={status} /></Td><Td className="text-xs">{detail}</Td></tr>;
  return (
    <>
      <PageHeader title="Integrations & sync" description="Engage reuses the ERP’s existing connections. A provider is shown as connected only after an authenticated test succeeds; nothing here is assumed." />
      <Flash sp={sp} />
      {demo && <Notice tone="info">Demo workspace: never synchronised with Shopify or any provider.</Notice>}
      <Section id="sync" title="Customer sync from Shopify orders" description="Reads the orders Madvert Track already imports from Shopify (no extra Shopify permission). New and changed orders are linked to customers; consent and contact details are refreshed. Webhook-driven orders appear after the next sync.">
        <div className="flex flex-wrap items-center gap-3 p-5 text-sm">
          <span>{r.linked} of {r.orders} Shopify orders linked to customers.</span>
          <form action={syncAction}><Button size="sm" disabled={demo || !staff.caps.configure}>Sync now</Button></form>
          <form action={syncAction}><input type="hidden" name="full" value="1" /><Button size="sm" variant="outline" disabled={demo || !staff.caps.configure}>Full re-check</Button></form>
          <form action={recalcAction}><Button size="sm" variant="ghost" disabled={!staff.caps.operate}>Recalculate figures only</Button></form>
        </div>
        <Table><thead><tr><Th>Run</Th><Th>Status</Th><Th>Started</Th><Th>Result</Th></tr></thead>
          <tbody>{r.runs.map((x, i) => <tr key={i}><Td>{x.kind.replace('_', ' ')}</Td><Td><Status s={x.status} /></Td><Td className="text-xs">{new Date(x.started_at).toLocaleString('en-GB', { timeZone: staff.brand.timezone })}</Td>
            <Td className="text-xs">{x.error ?? Object.entries(x.stats ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ')}</Td></tr>)}
            {r.runs.length === 0 && <tr><Td colSpan={4} className="py-6 text-center text-xs text-muted">No runs yet.</Td></tr>}</tbody></Table>
      </Section>
      <Section title="Connections">
        <Table><thead><tr><Th>Integration</Th><Th>Status</Th><Th>Details</Th></tr></thead>
          <tbody>
            {row('Shopify (shared)', r.store ? (r.store.status === 'verified' ? 'connected' : r.store.status) : 'not_connected', r.store ? `${r.store.shop_domain}${r.store.verified_at ? ` · verified ${new Date(r.store.verified_at).toISOString().slice(0, 10)}` : ''}. Customer and abandoned-checkout import needs extra scopes and Shopify protected customer data approval (see docs/engage/ENGAGE_ARCHITECTURE.md); not requested yet.` : 'Connect the store in Logistics › Integrations.')}
            {row('Madvert Track (orders, deliveries)', 'connected', 'Same database. Read-only contract engage.commerce.v1.')}
            {row('Madvert Growth (CAC)', r.growth ? 'connected' : 'not_set_up', r.growth ? 'Read-only: CAC from Growth’s own engine.' : 'Set up Marketing to see CAC and LTV:CAC.')}
            {row('Madvert Profit (costs)', r.profit ? 'connected' : 'not_set_up', 'Lifetime contribution per customer is not calculated yet (Phase 6).')}
            {r.conns.map((c) => row(`${c.kind === 'whatsapp' ? 'WhatsApp Business' : 'Email provider'}: ${c.label ?? ''}`, c.status === 'verified' ? 'connected' : c.status, c.last_error ?? 'Shared with Madvert Track notifications.'))}
            {!r.conns.some((c) => c.kind === 'whatsapp') && row('WhatsApp Business', 'not_connected', 'Phase 3. Will reuse Track’s notification connection; messaging stays off until templates, consent and a live test are verified (WHATSAPP_SETUP.md).')}
            {!r.conns.some((c) => c.kind === 'email') && row('Email marketing provider', 'not_connected', 'Phase 3. The platform in use (Shopify Messaging, Klaviyo, Omnisend, Brevo, Mailchimp) has not been confirmed yet (EMAIL_PROVIDER_SETUP.md).')}
            {row('Google Sheets', 'not_connected', 'Phase 7: “Customer Growth Master” will reuse the ERP Sheets service. Use the Export center meanwhile.')}
            {row('Anthropic API (AI assistance)', 'not_connected', 'Phase 5. Engage works fully without AI.')}
          </tbody></Table>
      </Section>
    </>
  );
}

import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { env } from '@/core/env';
import { Badge, Button, Card, CardBody, CardHeader, PageHeader, Table, Td, Th } from '@/components/ui';
import { ConnBadge } from '@/components/admin/status-badge';
import { fmtDate } from '@/lib/utils';
import { retryJob } from '../brand-actions';

export const metadata = { title: 'System health' };

export default async function Health() {
  const staff = await requireBrand();
  const e = env();
  const d = await asUser(staff.userId, async (tx) => ({
    jobs: await tx`select status, count(*)::int n from core.background_jobs where brand_id = ${staff.brand.id} and created_at > now() - interval '7 days' group by 1`,
    dead: await tx`select id, type, attempts, last_error, updated_at from core.background_jobs where brand_id = ${staff.brand.id} and status = 'dead' order by updated_at desc limit 30`,
    oldestQueued: (await tx`select min(run_at) as t from core.background_jobs where brand_id = ${staff.brand.id} and status = 'queued' and run_at < now()`)[0]?.t,
    hooks: await tx`select status, count(*)::int n, max(received_at) as last from core.webhook_events where brand_id = ${staff.brand.id} and received_at > now() - interval '7 days' group by 1`,
    stores: await tx`select shop_domain, status, verified_at, last_error, last_order_sync_at from core.stores where brand_id = ${staff.brand.id}`,
    conns: await tx`select label, provider_code, status, last_checked_at, last_error from track.courier_connections where brand_id = ${staff.brand.id}`,
    stale: (await tx`select count(*)::int n from track.shipments s join track.shipment_statuses st on st.code = s.current_status
                      where s.brand_id = ${staff.brand.id} and not st.is_terminal and s.dispatched_at is not null and s.is_demo = false
                        and coalesce(s.last_courier_update_at, s.dispatched_at) < now() - interval '48 hours'`)[0]?.n,
  }));
  const checks: [string, boolean, string][] = [
    ['Database', true, 'This page loaded from the database'],
    ['Encryption key', Boolean(process.env.MT_ENCRYPTION_KEY), 'MT_ENCRYPTION_KEY'],
    ['Cron secret', Boolean(e.CRON_SECRET), 'CRON_SECRET (jobs and sweeps run on schedule)'],
    ['Shopify app credentials', Boolean(e.SHOPIFY_CLIENT_ID && e.SHOPIFY_CLIENT_SECRET), 'SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET'],
    ['Email provider', Boolean(e.RESEND_API_KEY), 'RESEND_API_KEY'],
    ['WhatsApp Cloud API', Boolean(e.WHATSAPP_ACCESS_TOKEN && e.WHATSAPP_PHONE_NUMBER_ID), 'WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID'],
    ['Job queue flowing', !d.oldestQueued || Date.now() - new Date(d.oldestQueued).getTime() < 10 * 60_000, d.oldestQueued ? `Oldest due job waiting since ${fmtDate(d.oldestQueued, staff.brand.timezone)}` : 'No backlog'],
  ];
  return (
    <>
      <PageHeader title="System health" description="Configuration, queue, webhooks and integration status. Secrets are reported as set/missing only." />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card><CardHeader title="Configuration and queue" /><Table><tbody>{checks.map(([n, ok, hint]) => <tr key={n}><Td className="font-semibold">{n}</Td><Td><Badge tone={ok ? 'ok' : 'warn'}>{ok ? 'OK' : 'Missing'}</Badge></Td><Td className="text-xs text-muted">{hint}</Td></tr>)}</tbody></Table></Card>
        <Card><CardHeader title="Last 7 days" /><CardBody className="grid gap-2 text-sm">
          <p>Jobs: {d.jobs.map((j) => <Badge key={j.status} className="mr-1" tone={j.status === 'dead' ? 'bad' : j.status === 'succeeded' ? 'ok' : 'neutral'}>{j.status} {j.n}</Badge>)}</p>
          <p>Webhooks: {d.hooks.map((h) => <Badge key={h.status} className="mr-1" tone={h.status === 'failed' ? 'bad' : 'neutral'}>{h.status} {h.n}</Badge>)}{d.hooks.length === 0 && 'none received'}</p>
          <p>Shipments with no courier update for 48h: <b>{d.stale}</b></p></CardBody></Card>
        <Card><CardHeader title="Shopify stores" /><Table><tbody>{d.stores.map((s) => <tr key={s.shop_domain}><Td>{s.shop_domain}</Td><Td><ConnBadge status={s.status} /></Td><Td className="text-xs">Import {fmtDate(s.last_order_sync_at, staff.brand.timezone)}{s.last_error && <span className="block text-red-600">{s.last_error}</span>}</Td></tr>)}
          {d.stores.length === 0 && <tr><Td className="text-xs text-muted">No store connected.</Td></tr>}</tbody></Table></Card>
        <Card><CardHeader title="Courier connections" /><Table><tbody>{d.conns.map((c) => <tr key={c.label}><Td>{c.label}</Td><Td><ConnBadge status={c.status} /></Td><Td className="text-xs">{fmtDate(c.last_checked_at, staff.brand.timezone)}{c.last_error && <span className="block text-red-600">{c.last_error}</span>}</Td></tr>)}</tbody></Table></Card>
      </div>
      <Card className="mt-4"><CardHeader title="Dead-letter queue" description="Jobs that failed every retry. Fix the cause, then retry." />
        <Table><thead><tr><Th>Failed</Th><Th>Type</Th><Th>Attempts</Th><Th>Last error</Th><Th></Th></tr></thead>
          <tbody>{d.dead.map((j) => <tr key={j.id}><Td className="text-xs">{fmtDate(j.updated_at, staff.brand.timezone)}</Td><Td className="font-mono text-xs">{j.type}</Td><Td>{j.attempts}</Td><Td className="max-w-lg text-xs">{j.last_error}</Td>
            <Td><form action={retryJob}><input type="hidden" name="id" value={j.id} /><Button size="sm" variant="outline">Retry</Button></form></Td></tr>)}
            {d.dead.length === 0 && <tr><Td colSpan={5} className="text-center text-xs text-muted">Empty.</Td></tr>}</tbody></Table></Card>
    </>
  );
}

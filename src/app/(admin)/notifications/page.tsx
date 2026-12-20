import { requireBrand } from '@/core/auth';
import { asUser } from '@/core/db';
import { Badge, Button, Card, CardHeader, Empty, Notice, PageHeader, Table, Td, Th } from '@/components/ui';
import { fmtDate } from '@/lib/utils';
import { markAllRead, retryNotification } from '../engage-actions';

export const metadata = { title: 'Notification center' };

export default async function Notifications() {
  const staff = await requireBrand();
  const { inbox, jobs, brand } = await asUser(staff.userId, async (tx) => ({
    inbox: await tx`select * from track.staff_notifications where brand_id = ${staff.brand.id} order by created_at desc limit 50`,
    jobs: await tx`select j.*, (select l.recipient_masked from track.notification_logs l where l.job_id = j.id order by l.id desc limit 1) as recipient,
                          (select l.error from track.notification_logs l where l.job_id = j.id order by l.id desc limit 1) as error
                     from track.notification_jobs j where j.brand_id = ${staff.brand.id} order by j.created_at desc limit 100`,
    brand: (await tx`select messaging_enabled from core.brands where id = ${staff.brand.id}`)[0]!,
  }));
  const tz = staff.brand.timezone;
  return (
    <>
      <PageHeader title="Notification center" description="Staff inbox (alerts from automations) and the delivery log of every customer message." />
      {!brand.messaging_enabled && <Notice tone="warn">External messaging (email and WhatsApp) is <b>off</b> for this brand. Messages are logged as skipped until you turn it on in Settings, after credentials, consent rules, approved templates and a live test are confirmed.</Notice>}
      <Card className="mb-4">
        <CardHeader title="Staff inbox" action={<form action={markAllRead}><Button size="sm" variant="outline">Mark all read</Button></form>} />
        {inbox.length === 0 ? <Empty title="Inbox is empty" /> : (
          <Table><thead><tr><Th>When</Th><Th>Alert</Th><Th>Details</Th></tr></thead>
            <tbody>{inbox.map((n) => <tr key={n.id} className={n.read_at ? 'opacity-60' : ''}><Td className="whitespace-nowrap text-xs">{fmtDate(n.created_at, tz)}</Td>
              <Td className="font-semibold">{n.link ? <a className="text-electric" href={n.link}>{n.title}</a> : n.title}</Td><Td className="text-xs">{n.body}</Td></tr>)}</tbody></Table>)}
      </Card>
      <Card>
        <CardHeader title="Customer message log" description="One message per shipment milestone and channel (idempotency key). Failed messages retry automatically with backoff; dead ones can be retried here." />
        {jobs.length === 0 ? <Empty title="No messages yet" /> : (
          <Table><thead><tr><Th>Created</Th><Th>Event</Th><Th>Channel</Th><Th>Recipient</Th><Th>Status</Th><Th>Details</Th><Th></Th></tr></thead>
            <tbody>{jobs.map((j) => (
              <tr key={j.id}><Td className="whitespace-nowrap text-xs">{fmtDate(j.created_at, tz)}</Td><Td>{j.event}{j.is_test && <Badge className="ml-1">Test</Badge>}</Td><Td>{j.channel}</Td>
                <Td className="font-mono text-xs">{j.recipient ?? '—'}</Td>
                <Td><Badge tone={j.status === 'sent' ? 'ok' : ['failed', 'dead'].includes(j.status) ? 'bad' : 'neutral'}>{j.status}</Badge></Td>
                <Td className="text-xs">{j.skip_reason ?? j.error ?? (j.status === 'scheduled' ? `Quiet hours, sends ${fmtDate(j.scheduled_for, tz)}` : '')}</Td>
                <Td>{['failed', 'dead'].includes(j.status) && <form action={retryNotification}><input type="hidden" name="id" value={j.id} /><Button size="sm" variant="outline">Retry</Button></form>}</Td></tr>))}</tbody></Table>)}
      </Card>
    </>
  );
}

import { requireResearch, read } from '@/modules/research/context';
import { ALERT_RULES } from '@/modules/research/alerts';
import { Button, Empty, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status , dt } from '@/components/research/ui';
import { refreshAlertsAction, setAlertStatusAction } from '../actions';

export const metadata = { title: 'Alerts' };
export default async function Alerts({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireResearch();
  const rows = await read(staff, (tx) => tx`select * from research.alerts where brand_id = ${staff.brand.id} and (status <> 'resolved' or last_seen > now() - interval '30 days')
    order by (status = 'resolved'), case severity when 'critical' then 0 when 'warning' then 1 else 2 end, last_seen desc limit 300`);
  const label = Object.fromEntries(ALERT_RULES.map((r) => [r.key, r.label]));
  return (
    <>
      <PageHeader title="Research alerts" description="Rules run on recorded data only: a strong opportunity, a competitor price change of 10% or more, launches and offers on the watchlist, rising complaint themes, falling satisfaction, missing evidence, overdue development work, reviews waiting and stale research. Each alert is raised once and resolves itself when the condition clears."
        actions={<form action={refreshAlertsAction}><Button variant="outline" size="sm">Recalculate now</Button></form>} />
      <Flash sp={sp} />
      <Section title={`${rows.filter((r) => r.status !== 'resolved').length} open`}>
        {rows.length === 0 ? <Empty title="No alerts">Nothing needs attention right now.</Empty> : (
          <Table><thead><tr><Th>Severity</Th><Th>Alert</Th><Th>Rule</Th><Th>Recommendation</Th><Th>Seen</Th><Th>Status</Th><Th /></tr></thead><tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <Td><Status s={a.severity} /></Td>
                <Td>{a.href ? <a href={a.href} className="font-semibold text-electric hover:underline">{a.title}</a> : <span className="font-semibold">{a.title}</span>}</Td>
                <Td className="text-xs text-muted">{label[a.rule] ?? a.rule}</Td>
                <Td className="max-w-md text-xs">{a.recommendation}</Td>
                <Td className="whitespace-nowrap text-xs text-muted">{new Date(a.first_seen).toISOString().slice(0, 10)}</Td>
                <Td><Status s={a.status} /></Td>
                <Td className="whitespace-nowrap">{a.status !== 'resolved' && staff.caps.operate && (
                  <div className="flex gap-1">
                    {a.status === 'open' && <form action={setAlertStatusAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="acknowledged" /><Button size="sm" variant="ghost">Acknowledge</Button></form>}
                    <form action={setAlertStatusAction}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="resolved" /><Button size="sm" variant="outline">Resolve</Button></form>
                  </div>)}
                </Td>
              </tr>))}
          </tbody></Table>)}
      </Section>
    </>
  );
}

import { requireGrowth } from '@/modules/growth/context';
import { read } from '@/modules/growth/page-data';
import { ALERT_RULES, openAlerts } from '@/modules/growth/alerts';
import { Button, PageHeader, Table, Td, Th } from '@/components/ui';
import { Flash, Section, Status } from '@/components/growth/ui';
import { refreshAlertsAction, setAlertStatusAction } from '../actions';

export const metadata = { title: 'Alerts' };
export default async function Alerts({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const staff = await requireGrowth();
  const { list, recent } = await read(staff, async (tx) => ({ list: await openAlerts(tx, staff.brand.id), recent: await tx`select title, severity, resolved_at from growth.alerts where brand_id = ${staff.brand.id} and status = 'resolved' order by resolved_at desc limit 15` }));
  return (
    <>
      <PageHeader title="Alerts" description={`${ALERT_RULES.length} deterministic rules with minimum-data guards. An alert closes itself when its condition clears. Thresholds are configurable in Settings.`} actions={<form action={refreshAlertsAction}><Button size="sm" variant="outline">Recalculate now</Button></form>} />
      <Flash sp={sp} />
      <Section title={`Open (${list.length})`}>
        <Table><thead><tr><Th>Severity</Th><Th>Alert</Th><Th>Recommendation</Th><Th>Owner</Th><Th>Since</Th><Th /></tr></thead>
          <tbody>{list.map((a) => (
            <tr key={a.id}><Td><Status s={a.severity} />{a.status === 'acknowledged' && <div className="mt-1"><Status s="acknowledged" /></div>}</Td><Td><a href={a.href ?? '#'} className="font-semibold hover:text-electric">{a.title}</a><div className="text-[11px] text-muted">{ALERT_RULES.find((r) => r.key === a.rule)?.label}</div></Td>
              <Td className="max-w-80 text-xs">{a.recommendation}</Td><Td className="text-xs">{a.owner}</Td><Td className="text-xs text-muted">{new Date(a.first_seen).toISOString().slice(0, 10)}</Td>
              <Td><form action={setAlertStatusAction} className="flex gap-1"><input type="hidden" name="id" value={a.id} />{a.status === 'open' && <Button size="sm" variant="outline" name="status" value="acknowledged" disabled={!staff.caps.operate}>Acknowledge</Button>}<Button size="sm" variant="ghost" name="status" value="resolved" disabled={!staff.caps.operate}>Resolve</Button></form></Td></tr>
          ))}{list.length === 0 && <tr><Td colSpan={6} className="text-center text-muted">No open alerts.</Td></tr>}</tbody></Table>
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Rules"><Table><tbody>{ALERT_RULES.map((r) => <tr key={r.key}><Td><Status s={r.severity} /></Td><Td className="text-sm">{r.label}<div className="text-[11px] text-muted">{Object.entries(r.defaults).map(([k, v]) => `${k} ${v}`).join(' · ')}</div></Td><Td className="text-xs text-muted">{r.owner}</Td></tr>)}</tbody></Table></Section>
        <Section title="Recently resolved"><Table><tbody>{recent.map((r, i) => <tr key={i}><Td><Status s={r.severity} /></Td><Td className="text-sm">{r.title}</Td><Td className="text-xs text-muted">{r.resolved_at ? new Date(r.resolved_at).toISOString().slice(0, 10) : ''}</Td></tr>)}</tbody></Table></Section>
      </div>
    </>
  );
}
